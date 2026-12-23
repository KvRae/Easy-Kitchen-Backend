import { test, before, after } from 'node:test'
import assert from 'node:assert'
import { app, request, start, stop, signUp, as, login, lastCode, mails, mailer, PASSWORD, TestUser } from './helpers'
import { EmailCode } from '../src/models/emailCode'
import { UsageCounter } from '../src/models/usageCounter'
import { User } from '../src/models/user'

before(start)
after(stop)

const post = (path: string, body: object) => request(app).post(`/api/${path}`).send(body)
const wrong = (code: string) => (code === '111111' ? '222222' : '111111')
let counter = 0
const details = () => ({ username: `new${++counter}`, email: `new${counter}@example.com`, password: PASSWORD })

// An account made by an app version before 1.2
async function oldAccount(): Promise<TestUser> {
    const account = details()
    await post('register', account).expect(201)
    const { body } = await login(account.email, PASSWORD).expect(200)
    assert.equal(body.user.emailVerified, false)
    return { ...account, id: body.user.id, token: body.token, refreshToken: body.refreshToken }
}

test('an account exists only after its code is confirmed, and is then signed in', async () => {
    const account = details()
    const { body: { token } } = await post('signup', account).expect(200)
    assert.equal(mails[mails.length - 1].to, account.email)
    assert.equal(await User.countDocuments({ email: account.email }), 0)
    const stored = JSON.stringify(await EmailCode.find().lean())
    assert.ok(![token, lastCode(), PASSWORD].some((secret) => stored.includes(secret)))

    const { body } = await post('signup/confirm', { token, code: lastCode() }).expect(201)
    assert.deepEqual([body.user.email, body.user.emailVerified], [account.email, true])
    await as(body, request(app).get(`/api/users/${body.user.id}`)).expect(200)
    await login(account.email, PASSWORD).expect(200)
    await post('signup/confirm', { token, code: lastCode() }).expect(410)
})

test('an unconfirmed sign-up keeps neither the name nor the email', async () => {
    const account = details()
    const first = (await post('signup', account).expect(200)).body.token
    const firstCode = lastCode()
    const second = (await post('signup', { ...account, password: 'other-password' }).expect(200)).body.token
    await post('signup/confirm', { token: second, code: lastCode() }).expect(201)
    assert.equal((await post('signup/confirm', { token: first, code: firstCode }).expect(409)).body.code, 'account_exists')
    assert.equal((await post('signup', account).expect(409)).body.code, 'account_exists')
    await login(account.email, 'other-password').expect(200)
})

test('codes stop working after 5 wrong tries, when they expire, and with another token', async () => {
    const start = async () => {
        const { body } = await post('signup', details()).expect(200)
        return { token: body.token as string, code: lastCode() }
    }
    const guessed = await start()
    const guesses = await Promise.all(Array.from({ length: 8 }, () =>
        post('signup/confirm', { token: guessed.token, code: wrong(guessed.code) })))
    assert.equal(guesses.filter((r) => r.status === 403).length, 5)
    await post('signup/confirm', guessed).expect(410)

    const late = await start()
    await EmailCode.updateMany({}, { expiresAt: new Date(Date.now() - 1000) })
    await post('signup/confirm', late).expect(410)

    const [a, b] = [await start(), await start()]
    if (a.code !== b.code) await post('signup/confirm', { token: a.token, code: b.code }).expect(403)
    for (const bad of [{}, { token: a.token }, { token: { $gt: '' }, code: a.code }, { token: a.token, code: { $gt: '' } }]) {
        await post('signup/confirm', bad).expect(400)
    }
})

test('two confirmations at once create one account', async () => {
    const { body: { token } } = await post('signup', details()).expect(200)
    const code = lastCode()
    const results = await Promise.all([1, 2, 3].map(() => post('signup/confirm', { token, code })))
    assert.equal(results.filter((r) => r.status === 201).length, 1)
})

test('invalid details are refused without sending an email', async () => {
    const sent = mails.length
    const ok = details()
    for (const bad of [{ email: 'x' }, { password: '123' }, { username: ' ' }, { email: { $gt: '' } }]) {
        await post('signup', { ...ok, ...bad }).expect(400)
    }
    assert.equal(mails.length, sent)
})

test('an address gets 5 codes an hour, and a failed email does not count', async () => {
    const account = details()
    mailer.fail = true
    assert.equal((await post('signup', account).expect(502)).body.code, 'email_failed')
    mailer.fail = false
    for (let i = 0; i < 5; i++) await post('signup', account).expect(200)
    assert.equal((await post('signup', { ...account, email: account.email.toUpperCase() }).expect(429)).body.code, 'too_many')
    await post('signup', details()).expect(200)
})

test('a network and the whole app have a daily number of codes', async (t) => {
    t.after(async () => {
        process.env.EMAIL_CODES_PER_NETWORK = '1000'
        delete process.env.EMAIL_CODES_PER_DAY
    })
    for (const name of ['EMAIL_CODES_PER_NETWORK', 'EMAIL_CODES_PER_DAY']) {
        await UsageCounter.deleteMany({})
        process.env.EMAIL_CODES_PER_NETWORK = '1000'
        process.env[name] = '1'
        await post('signup', details()).expect(200)
        await post('signup', details()).expect(429)
    }
})

test('an older account confirms its email once, only with its own code', async () => {
    const [user, other] = [await oldAccount(), await oldAccount()]
    await post('email/code', {}).expect(401)
    const { body: { token } } = await as(user, post('email/code', {})).expect(200)
    const code = lastCode()
    await as(other, post('email/confirm', { token, code })).expect(410)
    await post('signup/confirm', { token, code }).expect(410)
    assert.equal((await as(user, post('email/confirm', { token, code: wrong(code) })).expect(403)).body.code, 'wrong_code')
    assert.equal((await as(user, post('email/confirm', { token, code })).expect(200)).body.user.emailVerified, true)
    assert.equal((await as(user, post('email/code', {})).expect(409)).body.code, 'already_verified')
    assert.equal((await User.findById(other.id))!.emailVerified, false)
})

test('changing the email needs a new confirmation, and old codes do not count for it', async () => {
    const user = await signUp()
    const change = (body: object) => as(user, request(app).patch(`/api/users/${user.id}`)).send(body).expect(200)
    await change({ phone: '12345678' })
    assert.equal((await User.findById(user.id))!.emailVerified, true)

    // A reset code sent to the old address must not confirm the new one
    const { body: { token } } = await post('forgot', { email: user.email }).expect(200)
    const { body: { resetToken } } = await post('verify', { token, resetCode: lastCode() }).expect(200)
    await change({ email: 'moved1@example.com' })
    assert.equal((await User.findById(user.id))!.emailVerified, false)
    await post('reset', { resetToken, password: 'new-password' }).expect(403)

    const sent = (await as(user, post('email/code', {})).expect(200)).body.token
    const code = lastCode()
    await change({ email: 'moved2@example.com' })
    await as(user, post('email/confirm', { token: sent, code })).expect(410)
})

test('a password reset confirms the email it was sent to', async () => {
    const user = await oldAccount()
    const { body: { token } } = await post('forgot', { email: user.email }).expect(200)
    const { body: { resetToken } } = await post('verify', { token, resetCode: lastCode() }).expect(200)
    await post('reset', { resetToken, password: 'new-password' }).expect(200)
    assert.equal((await login(user.email, 'new-password').expect(200)).body.user.emailVerified, true)
})

test('app versions before 1.2 can register until the cut-off day', async (t) => {
    t.after(() => { process.env.LEGACY_APPS_UNTIL = '2999-01-01' })
    process.env.LEGACY_APPS_UNTIL = '2020-01-01'
    assert.equal((await post('register', details()).expect(426)).body.code, 'update_required')
})
