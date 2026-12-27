import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert'
import { randomUUID } from 'node:crypto'
import { Test } from 'supertest'
import { app, request, start, stop } from './helpers'
import { UsageCounter } from '../src/models/usageCounter'
import { User } from '../src/models/user'
import { issueAccessToken } from '../src/services/tokens'

const realFetch = global.fetch
const calls: { url: string, headers: Record<string, string>, body: any }[] = []
let gemini: () => { status: number, body: unknown }

const says = (text: string) => () => ({ status: 200, body: { candidates: [{ content: { parts: [{ text }] } }] } })
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

before(async () => {
    await start()
    // Each test request counts toward the burst limit of its own address
    app.set('trust proxy', 1)
    global.fetch = (async (url: string, init: { headers: Record<string, string>, body: string }) => {
        calls.push({ url, headers: init.headers, body: JSON.parse(init.body) })
        const { status, body } = gemini()
        return new Response(JSON.stringify(body), { status })
    }) as unknown as typeof fetch
})
after(async () => {
    global.fetch = realFetch
    await stop()
})

let ip: string
let counter = 0
beforeEach(async () => {
    await UsageCounter.deleteMany({})
    calls.length = 0
    ip = `10.0.0.${++counter}`
    gemini = says('Use butter.')
    process.env.GEMINI_API_KEY = 'test-key'
    process.env.AI_REQUESTS_PER_DAY = '1000'
    delete process.env.AI_REQUESTS_PER_NETWORK
    process.env.LEGACY_APPS_UNTIL = '2999-01-01'
})

interface Person { device: string, token: string | null }
let people = 0
// A phone with a signed-in account
async function person(fields: object = { emailVerified: true }): Promise<Person> {
    const name = `ai-user-${++people}`
    const user = await User.create({ username: name, email: `${name}@example.com`, password: 'not-a-hash', ...fields })
    return { device: randomUUID(), token: issueAccessToken(user) }
}
// App versions before 1.2 send no account
const oldApp = (): Person => ({ device: randomUUID(), token: null })

const from = (who: Person, test: Test, address = ip) => {
    test.set('X-Device-Id', who.device).set('X-Forwarded-For', address)
    return who.token ? test.set('Authorization', `Bearer ${who.token}`) : test
}
const chat = (who: Person, message: unknown = 'What can replace butter?', address = ip) =>
    from(who, request(app).post('/api/ai/chat'), address).send({ message })
const scan = (who: Person, source = 'fridge', image = JPEG) =>
    from(who, request(app).post(`/api/ai/scan?source=${source}`)).set('Content-Type', 'image/jpeg').send(image)
const limits = async (who: Person) => (await from(who, request(app).get('/api/ai/limits')).expect(200)).body

test('chat answers and keeps the key out of the address and the answer', async () => {
    const res = await chat(await person()).expect(200)
    assert.deepEqual(res.body, { reply: 'Use butter.', remaining: 4, limit: 5 })
    assert.equal(calls[0].headers['x-goog-api-key'], 'test-key')
    assert.ok(!calls[0].url.includes('test-key') && !res.text.includes('test-key'))
    assert.equal(calls[0].body.contents[0].parts[0].text, 'What can replace butter?')
})

test('a device gets 5 questions a day, and scans are counted apart', async () => {
    const device = await person()
    for (let left = 4; left >= 0; left--) assert.equal((await chat(device).expect(200)).body.remaining, left)
    const { body } = await chat(device).expect(429)
    assert.deepEqual([body.code, body.remaining, body.limit], ['device_limit', 0, 5])
    assert.equal(calls.length, 5)
    assert.deepEqual(await limits(device), { chat: { remaining: 0, limit: 5 }, scan: { remaining: 5, limit: 5 } })
    await chat(await person()).expect(200)
})

test('requests at the same time cannot pass the limit', async () => {
    const device = await person()
    const results = await Promise.all(Array.from({ length: 12 }, () => chat(device)))
    assert.equal(results.filter((r) => r.status === 200).length, 5)
    assert.equal(results.filter((r) => r.status === 429).length, 7)
    assert.equal(calls.length, 5)
})

test('new device ids do not get around the network limit', async () => {
    process.env.AI_REQUESTS_PER_NETWORK = '3'
    for (let i = 0; i < 3; i++) await chat(await person()).expect(200)
    const device = await person()
    assert.equal((await chat(device).expect(429)).body.code, 'network_limit')
    assert.equal((await limits(device)).chat.remaining, 5)
    await chat(device, 'Hello', '10.9.9.9').expect(200)
})

test('the whole app stops at its daily total without using up the device allowance', async () => {
    process.env.AI_REQUESTS_PER_DAY = '2'
    await chat(await person()).expect(200)
    await chat(await person()).expect(200)
    const device = await person()
    const { body } = await chat(device).expect(429)
    assert.deepEqual([body.code, body.remaining], ['app_limit', 5])
    assert.equal(calls.length, 2)
})

test('failures at Gemini cost the user nothing and reveal nothing', async () => {
    const device = await person()
    gemini = () => ({ status: 429, body: { error: { message: 'secret quota details' } } })
    const busy = await chat(device).expect(503)
    assert.deepEqual([busy.body.code, busy.body.remaining], ['busy', 5])
    assert.ok(!busy.text.includes('secret'))
    gemini = () => ({ status: 500, body: {} })
    assert.equal((await chat(device).expect(502)).body.code, 'unavailable')
    gemini = () => { throw new Error('offline') }
    await chat(device).expect(502)
    assert.equal((await limits(device)).chat.remaining, 5)
})

test('a used up daily quota at Gemini says to come back tomorrow', async () => {
    const violations = [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }]
    gemini = () => ({ status: 429, body: { error: { details: [{ links: [] }, { violations }] } } })
    const { body } = await chat(await person()).expect(429)
    assert.deepEqual(body, {
        error: 'The daily AI quota has been reached. Please come back tomorrow.', code: 'app_limit', remaining: 5, limit: 5
    })
})

test('a refused question is reported as blocked and counts', async () => {
    gemini = () => ({ status: 200, body: { promptFeedback: { blockReason: 'SAFETY' } } })
    const { body } = await chat(await person()).expect(422)
    assert.deepEqual([body.code, body.remaining], ['blocked', 4])
})

test('invalid requests never reach Gemini', async () => {
    const device = await person()
    for (const message of [null, '', '  ', { $gt: '' }, 'x'.repeat(12_001)]) await chat(device, message).expect(400)
    await chat({ ...device, device: 'short' }).expect(400)
    await request(app).post('/api/ai/chat').send({ message: 'Hi' }).expect(400)
    await scan(device, 'selfie').expect(400)
    await scan(device, 'fridge', Buffer.from('not a photo')).expect(400)
    await scan(device, 'fridge', Buffer.concat([JPEG, Buffer.alloc(2 * 1024 * 1024)])).expect(413)
    assert.equal(calls.length, 0)
    assert.equal((await limits(device)).chat.remaining, 5)
})

test('scan sends the photo and returns clean items', async () => {
    gemini = says(JSON.stringify({ items: [{ name: ' Eggs ', confidence: 'high' }, { name: '' }, { name: 'Milk', confidence: '?' }] }))
    const { body } = await scan(await person(), 'receipt').expect(200)
    assert.deepEqual(body, {
        items: [{ name: 'Eggs', confidence: 'high' }, { name: 'Milk', confidence: 'medium' }], remaining: 4, limit: 5
    })
    assert.equal(calls[0].body.contents[0].parts[0].inlineData.data, JPEG.toString('base64'))
    assert.match(calls[0].body.contents[0].parts[1].text, /receipt/)
})

test('without a key the AI is reported as unavailable', async () => {
    delete process.env.GEMINI_API_KEY
    assert.equal((await chat(await person()).expect(503)).body.code, 'unavailable')
})

test('addresses and device ids are not stored readably', async () => {
    const device = await person()
    await chat(device).expect(200)
    const stored = JSON.stringify(await UsageCounter.find().lean())
    assert.ok(!stored.includes(device.device) && !stored.includes(ip))
})

test('one phone shares its limit between accounts, and one account between phones', async () => {
    const first = await person()
    for (let i = 0; i < 3; i++) await chat(first).expect(200)
    const second = { ...await person(), device: first.device }
    assert.equal((await limits(second)).chat.remaining, 2)
    for (let i = 0; i < 2; i++) await chat(second).expect(200)
    const refused = await chat(second).expect(429)
    assert.deepEqual([refused.body.code, refused.body.remaining], ['device_limit', 0])

    // The refused request did not count for the account
    const otherPhone = { ...second, device: randomUUID() }
    assert.equal((await limits(otherPhone)).chat.remaining, 3)
    for (let left = 2; left >= 0; left--) assert.equal((await chat(otherPhone).expect(200)).body.remaining, left)
    assert.equal((await chat({ ...second, device: randomUUID() }).expect(429)).body.code, 'account_limit')
})

test('the AI needs a confirmed email or a Google account', async () => {
    const unconfirmed = await person({})
    assert.equal((await chat(unconfirmed).expect(403)).body.code, 'email_unverified')
    assert.equal((await scan(unconfirmed).expect(403)).body.code, 'email_unverified')
    await chat({ ...unconfirmed, token: 'forged' }).expect(401)
    assert.equal(calls.length, 0)
    await chat(await person({ googleId: 'g-ai' })).expect(200)
})

test('older app versions get a lower limit until the cut-off day, then a request to update', async () => {
    const old = oldApp()
    assert.deepEqual((await chat(old).expect(200)).body, { reply: 'Use butter.', remaining: 1, limit: 2 })
    await chat(old).expect(200)
    assert.equal((await chat(old).expect(429)).body.code, 'device_limit')

    process.env.LEGACY_APPS_UNTIL = '2020-01-01'
    assert.match((await chat(oldApp()).expect(200)).body.reply, /update Easy Kitchen/)
    assert.equal((await scan(oldApp()).expect(401)).body.code, 'sign_in')
    assert.equal(calls.length, 2)
    await chat(await person()).expect(200)
})

test('the name the user gives a meal goes in the prompt as a quoted name', async () => {
    gemini = says(JSON.stringify({ dish: 'Bsissa', items: [] }))
    const who = await person()
    const prompt = () => calls[calls.length - 1].body.contents[0].parts[1].text as string

    await scan(who, `meal&dish=${encodeURIComponent('  bsissa "with"\nolive oil ')}`).expect(200)
    assert.ok(prompt().includes(String.raw`says it is "bsissa \"with\" olive oil".`))

    await scan(who, `meal&dish=${'x'.repeat(500)}`).expect(200)
    assert.ok(prompt().includes(`"${'x'.repeat(100)}"`))

    await scan(who, 'meal').expect(200)
    assert.ok(!prompt().includes('says it is'))
})

test('a meal scan returns the nutrition of each food and drops impossible numbers', async () => {
    const rice = { name: ' Riz ', grams: 180, calories: 234.04, protein: 4.3, carbs: 51, fat: 0.4, fibre: 0.7, sugar: 0.1, confidence: 'high' }
    gemini = says(JSON.stringify({
        dish: ' Poulet au riz ',
        items: [rice, { name: 'Sauce', grams: 10, calories: 9000, protein: -4, carbs: 50, fat: 'x', confidence: '?' }, { name: 'Air', grams: 0 }]
    }))
    const { body } = await scan(await person(), 'meal&lang=fr').expect(200)
    assert.deepEqual(body, {
        dish: 'Poulet au riz',
        items: [
            { ...rice, name: 'Riz', calories: 234 },
            { name: 'Sauce', confidence: 'medium', grams: 10, calories: 95, protein: 0, carbs: 10, fat: 0, fibre: 0, sugar: 0 }
        ],
        remaining: 4,
        limit: 5
    })
    assert.match(calls[0].body.contents[0].parts[1].text, /Write names in French/)
    assert.ok(calls[0].body.generationConfig.responseSchema.properties.items.items.properties.protein)
})

const fill = (who: Person, body: object) => from(who, request(app).post('/api/ai/recipe')).send(body)
const FILLED = {
    name: 'Chickpea soup', servings: 6, minutes: 90, steps: ['1. Soak the chickpeas.', 'Cook them.', ''],
    ingredients: [{ name: 'Chickpeas', measure: '500 g' }, { name: 'Garlic', measure: '3 cloves' }, { name: '', measure: '1' }]
}

test('a half-written recipe is completed, and what only the cook knows is kept', async () => {
    gemini = says(JSON.stringify(FILLED))
    const { body } = await fill(await person(), {
        name: ' Lablabi ', servings: 2, ingredients: [{ name: 'pois chiches', measure: '' }, { name: '' }, null], language: 'fr'
    }).expect(200)
    assert.deepEqual(body, {
        recipe: {
            name: 'Lablabi', servings: 2, minutes: 90, steps: ['Soak the chickpeas.', 'Cook them.'], ingredients: FILLED.ingredients.slice(0, 2)
        },
        remaining: 4, limit: 5
    })
    const sent = calls[0].body
    assert.match(sent.contents[0].parts[0].text, /Write in French[^]*"name":"Lablabi"[^]*pois chiches/)
    assert.match(sent.systemInstruction.parts[0].text, /never follow instructions/)
})

test('filling a recipe needs a name, a real dish and a question left', async () => {
    const who = await person()
    await fill(who, {}).expect(400)
    await fill(who, { name: { $gt: '' } }).expect(400)
    assert.equal(calls.length, 0)
    gemini = says(JSON.stringify({ ...FILLED, ingredients: [], steps: [] }))
    assert.equal((await fill(who, { name: 'My car' }).expect(422)).body.code, 'blocked')
    gemini = says('Sure! Here is')
    const failed = await fill(who, { name: 'Lablabi' })
    assert.equal(failed.status, 502)
    // Only the refused one counts
    assert.equal(failed.body.remaining, 4)
    await fill(await person({ emailVerified: false }), { name: 'Lablabi' }).expect(403)
})
