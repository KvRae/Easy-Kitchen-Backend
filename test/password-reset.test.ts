import { test, before, after } from 'node:test'
import assert from 'node:assert'
import { OAuth2Client } from 'google-auth-library'
import { TestUser, app, request, start, stop, signUp, as, login, lastCode, mails, mailer, PASSWORD } from './helpers'
import { PasswordReset } from '../src/models/passwordReset'

before(start)
after(stop)

const post = (path: string, body: object) => request(app).post(`/api/${path}`).send(body)
const forgot = async (user: TestUser) => {
    const { body } = await post('forgot', { email: user.email }).expect(200)
    return { token: body.token, code: lastCode() }
}
const wrong = (code: string) => (code === '111111' ? '222222' : '111111')
const NEW = 'brand-new-password'

test('installed app versions can still reset: forgot, verify, reset with email and password', async () => {
    const user = await signUp()
    const { token, code } = await forgot(user)
    const verified = await post('verify', { resetCode: code, token }).expect(200)
    assert.equal(verified.body.verified, true)
    const { body } = await post('reset', { email: user.email, password: NEW }).expect(200)
    assert.equal(body.email, user.email)
    await login(user.email, NEW).expect(200)
    await login(user.email, PASSWORD).expect(401)
    // only once
    await post('reset', { email: user.email, password: 'another-password' }).expect(403)
})

test('reset token flow signs out every device and works once', async () => {
    const user = await signUp()
    const { token, code } = await forgot(user)
    const { resetToken } = (await post('verify', { resetCode: code, token }).expect(200)).body
    const results = await Promise.all([1, 2, 3].map(() => post('reset', { resetToken, password: NEW })))
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 403, 403])
    await login(user.email, NEW).expect(200)
    await as(user, request(app).get(`/api/users/${user.id}`)).expect(401)
    await post('refresh', { refreshToken: user.refreshToken }).expect(401)
})

test('a password cannot be reset without a verified code', async () => {
    const user = await signUp()
    await post('reset', { email: user.email, password: NEW }).expect(403)
    const { token } = await forgot(user)
    await post('reset', { email: user.email, password: NEW }).expect(403)
    for (const resetToken of [token, 'guess']) await post('reset', { resetToken, password: NEW }).expect(403)
    await post('reset', { email: { $gt: '' }, password: NEW }).expect(400)
    await login(user.email, PASSWORD).expect(200)
})

test('the email-only reset can be switched off', async () => {
    const user = await signUp()
    const { token, code } = await forgot(user)
    const { resetToken } = (await post('verify', { resetCode: code, token }).expect(200)).body
    process.env.ALLOW_LEGACY_RESET = 'false'
    try {
        await post('reset', { email: user.email, password: NEW }).expect(403)
        await post('reset', { resetToken, password: NEW }).expect(200)
    } finally {
        delete process.env.ALLOW_LEGACY_RESET
    }
})

test('the token returned by forgot does not reveal the code', async () => {
    const { token, code } = await forgot(await signUp())
    const decoded = token.split('.').map((part: string) => Buffer.from(part, 'base64').toString()).join()
    assert.ok(!token.includes(code) && !decoded.includes(code))
    assert.ok(!JSON.stringify(await PasswordReset.find().lean()).includes(code))
})

test('a code stops working after five guesses, even in parallel', async () => {
    const user = await signUp()
    const { token, code } = await forgot(user)
    const guesses = await Promise.all(
        Array.from({ length: 8 }, () => post('verify', { resetCode: wrong(code), token })))
    assert.equal(guesses.filter((r) => r.status === 403).length, 5)
    await post('verify', { resetCode: code, token }).expect(401)
})

test('expired codes and expired verifications are rejected', async () => {
    const user = await signUp()
    const past = new Date(Date.now() - 1000)
    let reset = await forgot(user)
    await PasswordReset.updateMany({ user: user.id }, { codeExpiresAt: past })
    await post('verify', { resetCode: reset.code, token: reset.token }).expect(401)

    reset = await forgot(user)
    await post('verify', { resetCode: reset.code, token: reset.token }).expect(200)
    await PasswordReset.updateMany({ user: user.id }, { resetExpiresAt: past })
    await post('reset', { email: user.email, password: NEW }).expect(403)
})

test('a new request replaces the previous code, and requests are limited', async () => {
    const user = await signUp()
    const first = await forgot(user)
    await forgot(user)
    await post('verify', { resetCode: first.code, token: first.token }).expect(401)
    for (let i = 0; i < 3; i++) await forgot(user)
    await post('forgot', { email: user.email }).expect(429)
})

test('email failure is reported, and usernames are escaped in the email', async () => {
    const user = await signUp()
    mailer.fail = true
    await post('forgot', { email: user.email }).expect(500)
    mailer.fail = false

    const email = 'html@example.com'
    await post('register', { username: '<b>x</b>', email, password: PASSWORD }).expect(201)
    await post('forgot', { email }).expect(200)
    assert.ok(!mails[mails.length - 1].html.includes('<b>x</b>'))
})

test('the code goes only to the account, from the configured sender, also as text', async () => {
    const user = await signUp()
    const { code } = await forgot(user)
    const mail = mails[mails.length - 1]
    assert.equal(mail.to, user.email)
    assert.equal(mail.from, 'sender@example.com')
    assert.ok(mail.text.includes(code))
})

test('a Google account can set a password, and both ways open the same account', async (t) => {
    const email = 'google@example.com'
    t.mock.method(OAuth2Client.prototype, 'verifyIdToken', async () => ({
        getPayload: () => ({ sub: 'g-reset', email, email_verified: true, name: 'Google Person' })
    }))
    const google = async () => (await post('auth/google', { idToken: 'token' }).expect(200)).body.user.id
    const id = await google()
    const { token } = (await post('forgot', { email }).expect(200)).body
    const { resetToken } = (await post('verify', { resetCode: lastCode(), token }).expect(200)).body
    await post('reset', { resetToken, password: NEW }).expect(200)
    assert.equal((await login(email, NEW).expect(200)).body.user.id, id)
    assert.equal(await google(), id)
})
