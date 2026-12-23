import { test, before, after } from 'node:test'
import assert from 'node:assert'
import jwt from 'jsonwebtoken'
import { OAuth2Client } from 'google-auth-library'
import { TestUser, app, request, start, stop, signUp, as, login, PASSWORD } from './helpers'
import { Session } from '../src/models/session'
import { User } from '../src/models/user'

before(start)
after(stop)

const refresh = (refreshToken: unknown) => request(app).post('/api/refresh').send({ refreshToken })
const profile = (user: TestUser) => as(user, request(app).get(`/api/users/${user.id}`))

test('login returns the fields the Android app reads', async () => {
    const user = await signUp()
    const { body } = await login(user.email, PASSWORD).expect(200)
    assert.equal(body.user.username, user.username)
    assert.ok(body.token && body.refreshToken)
    assert.equal(body.user.password, undefined)
    assert.ok(!JSON.stringify(await Session.find().lean()).includes(body.refreshToken.split('.')[1]))
})

test('login rejects wrong passwords, unknown users and query operators', async () => {
    const user = await signUp()
    await login(user.email, 'wrong-password').expect(401)
    await login('nobody@example.com', PASSWORD).expect(401)
    await login({ $gt: '' }, PASSWORD).expect(400)
    await login(user.email, { $gt: '' }).expect(400)
})

test('login is limited after repeated failures without affecting other accounts', async () => {
    const [user, other] = [await signUp(), await signUp()]
    for (let i = 0; i < 10; i++) await login(user.email, 'wrong-password').expect(401)
    const { body } = await login(user.email, PASSWORD).expect(429)
    assert.equal(typeof body.error, 'string')
    await login(other.email, PASSWORD).expect(200)
})

test('refresh rotates the token, and replaying an old one ends the session', async () => {
    const user = await signUp()
    const first = (await refresh(user.refreshToken).expect(200)).body
    assert.notEqual(first.refreshToken, user.refreshToken)
    await profile({ ...user, token: first.token }).expect(200)

    await refresh(user.refreshToken).expect(401)
    await refresh(first.refreshToken).expect(401)
})

test('parallel use of one refresh token succeeds at most once', async () => {
    const user = await signUp()
    const results = await Promise.all(Array.from({ length: 5 }, () => refresh(user.refreshToken)))
    assert.equal(results.filter((r) => r.status === 200).length, 1)
})

test('logout ends the session, malformed refresh tokens are rejected', async () => {
    const user = await signUp()
    await request(app).post('/api/logout').send({ refreshToken: user.refreshToken }).expect(200)
    await refresh(user.refreshToken).expect(401)
    for (const bad of [undefined, 'x', 'a.b.c', { $gt: '' }]) await refresh(bad).expect(401)
})

test('expired sessions cannot be refreshed', async () => {
    const user = await signUp()
    await Session.updateMany({ user: user.id }, { expiresAt: new Date(Date.now() - 1000) })
    await refresh(user.refreshToken).expect(401)
})

test('forged, expired, unsigned and old-format access tokens are rejected', async () => {
    const user = await signUp()
    const options = { subject: user.id, issuer: 'easy-kitchen', audience: 'easy-kitchen-api' }
    const secret = process.env.JWT_SECRET!
    const bad = [
        jwt.sign({ ver: 0 }, 'another-secret', options),
        jwt.sign({ ver: 0 }, secret, { ...options, expiresIn: -1 }),
        jwt.sign({ ver: 0 }, null, { ...options, algorithm: 'none' }),
        jwt.sign({ userId: user.id }, secret),
        jwt.sign({ resetCode: 123456 }, secret)
    ]
    for (const token of bad) await profile({ ...user, token }).expect(401)
    await request(app).get(`/api/users/${user.id}`).expect(401)
    await profile(user).expect(200)
})

test('changing the password signs out other devices and keeps this one', async () => {
    const user = await signUp()
    const change = (oldPassword: string) => as(user, request(app).put(`/api/users/${user.id}`))
        .send({ oldPassword, newPassword: 'second-password' })
    await change('wrong').expect(401)
    const { body } = await change(PASSWORD).expect(200)

    await profile(user).expect(401)
    await refresh(user.refreshToken).expect(401)
    await profile({ ...user, token: body.token }).expect(200)
    await refresh(body.refreshToken).expect(200)
    await login(user.email, PASSWORD).expect(401)
    await login(user.email, 'second-password').expect(200)
})

test('deleting an account invalidates its tokens', async () => {
    const user = await signUp()
    const { body } = await as(user, request(app).delete(`/api/users/${user.id}`)).expect(200)
    assert.equal(body.data.password, undefined)
    await profile(user).expect(401)
    await refresh(user.refreshToken).expect(401)
})

test('Google sign-in creates one account per Google id', async (t) => {
    const existing = await signUp()
    const google = () => request(app).post('/api/auth/google').send({ idToken: 'token' })
    let payload: object | null = null
    t.mock.method(OAuth2Client.prototype, 'verifyIdToken', async ({ audience }: { audience: string }) => {
        assert.equal(audience, 'test-client-id')
        if (!payload) throw new Error('bad token')
        return { getPayload: () => payload }
    })
    await google().expect(401)
    payload = { sub: 'g-1', email: 'g@example.com', email_verified: false, name: 'G' }
    await google().expect(401)
    payload = { email: 'g@example.com', email_verified: true, name: 'G' }
    await google().expect(401)

    // Taken username, and two first sign-ins at once
    payload = { sub: 'g-1', email: 'g@example.com', email_verified: true, name: existing.username }
    const [first, second] = await Promise.all([google().expect(200), google().expect(200)])
    assert.ok(first.body.token && first.body.refreshToken)
    assert.equal(first.body.user.id, second.body.user.id)
    assert.notEqual(first.body.user.username, existing.username)
    assert.equal(first.body.user.googleId, undefined)
    const stored = await User.findOne({ email: 'g@example.com' }).select('+password')
    assert.equal(stored!.googleId, 'g-1')
    assert.match(stored!.password!, /^\$2/)

    // Same person with a new address
    payload = { sub: 'g-1', email: 'new@example.com', email_verified: true, name: 'G' }
    assert.equal((await google().expect(200)).body.user.id, first.body.user.id)
    // Someone else who now has the old address
    payload = { sub: 'g-2', email: 'g@example.com', email_verified: true, name: 'H' }
    assert.equal((await google().expect(409)).body.code, 'email_in_use')
})

test('Google sign-in does not take over an account that has a password', async (t) => {
    const existing = await signUp()
    t.mock.method(OAuth2Client.prototype, 'verifyIdToken', async () => ({
        getPayload: () => ({ sub: 'g-3', email: existing.email, email_verified: true, name: 'G' })
    }))
    const { body } = await request(app).post('/api/auth/google').send({ idToken: 'token' }).expect(409)
    assert.equal(body.token, undefined)
    await login(existing.email, PASSWORD).expect(200)
})

test('unexpected errors and unknown routes are not reported as success', async (t) => {
    const user = await signUp()
    await request(app).get('/api/nothing').expect(404)
    await request(app).post('/api/login').set('Content-Type', 'application/json').send('{bad').expect(400)
    t.mock.method(User, 'findById', async () => { throw new Error('database down') })
    await profile(user).expect(500)
})
