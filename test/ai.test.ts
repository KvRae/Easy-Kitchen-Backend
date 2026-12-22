import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert'
import { randomUUID } from 'node:crypto'
import { app, request, start, stop } from './helpers'
import { AiUsage } from '../src/models/aiUsage'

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
    await AiUsage.deleteMany({})
    calls.length = 0
    ip = `10.0.0.${++counter}`
    gemini = says('Use butter.')
    process.env.GEMINI_API_KEY = 'test-key'
    process.env.AI_REQUESTS_PER_DAY = '1000'
    delete process.env.AI_REQUESTS_PER_NETWORK
})

const chat = (device: string, message: unknown = 'What can replace butter?', from = ip) =>
    request(app).post('/api/ai/chat').set('X-Device-Id', device).set('X-Forwarded-For', from).send({ message })
const scan = (device: string, source = 'fridge', image = JPEG) =>
    request(app).post(`/api/ai/scan?source=${source}`).set('X-Device-Id', device).set('X-Forwarded-For', ip)
        .set('Content-Type', 'image/jpeg').send(image)
const limits = async (device: string) =>
    (await request(app).get('/api/ai/limits').set('X-Device-Id', device).set('X-Forwarded-For', ip).expect(200)).body

test('chat answers and keeps the key out of the address and the answer', async () => {
    const res = await chat(randomUUID()).expect(200)
    assert.deepEqual(res.body, { reply: 'Use butter.', remaining: 4, limit: 5 })
    assert.equal(calls[0].headers['x-goog-api-key'], 'test-key')
    assert.ok(!calls[0].url.includes('test-key') && !res.text.includes('test-key'))
    assert.equal(calls[0].body.contents[0].parts[0].text, 'What can replace butter?')
})

test('a device gets 5 questions a day, and scans are counted apart', async () => {
    const device = randomUUID()
    for (let left = 4; left >= 0; left--) assert.equal((await chat(device).expect(200)).body.remaining, left)
    const { body } = await chat(device).expect(429)
    assert.deepEqual([body.code, body.remaining, body.limit], ['device_limit', 0, 5])
    assert.equal(calls.length, 5)
    assert.deepEqual(await limits(device), { chat: { remaining: 0, limit: 5 }, scan: { remaining: 5, limit: 5 } })
    await chat(randomUUID()).expect(200)
})

test('requests at the same time cannot pass the limit', async () => {
    const device = randomUUID()
    const results = await Promise.all(Array.from({ length: 12 }, () => chat(device)))
    assert.equal(results.filter((r) => r.status === 200).length, 5)
    assert.equal(results.filter((r) => r.status === 429).length, 7)
    assert.equal(calls.length, 5)
})

test('new device ids do not get around the network limit', async () => {
    process.env.AI_REQUESTS_PER_NETWORK = '3'
    for (let i = 0; i < 3; i++) await chat(randomUUID()).expect(200)
    const device = randomUUID()
    assert.equal((await chat(device).expect(429)).body.code, 'network_limit')
    assert.equal((await limits(device)).chat.remaining, 5)
    await chat(device, 'Hello', '10.9.9.9').expect(200)
})

test('the whole app stops at its daily total without using up the device allowance', async () => {
    process.env.AI_REQUESTS_PER_DAY = '2'
    await chat(randomUUID()).expect(200)
    await chat(randomUUID()).expect(200)
    const device = randomUUID()
    const { body } = await chat(device).expect(429)
    assert.deepEqual([body.code, body.remaining], ['app_limit', 5])
    assert.equal(calls.length, 2)
})

test('failures at Gemini cost the user nothing and reveal nothing', async () => {
    const device = randomUUID()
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
    const { body } = await chat(randomUUID()).expect(429)
    assert.deepEqual(body, {
        error: 'The daily AI quota has been reached. Please come back tomorrow.', code: 'app_limit', remaining: 5, limit: 5
    })
})

test('a refused question is reported as blocked and counts', async () => {
    gemini = () => ({ status: 200, body: { promptFeedback: { blockReason: 'SAFETY' } } })
    const { body } = await chat(randomUUID()).expect(422)
    assert.deepEqual([body.code, body.remaining], ['blocked', 4])
})

test('invalid requests never reach Gemini', async () => {
    const device = randomUUID()
    for (const message of [null, '', '  ', { $gt: '' }, 'x'.repeat(12_001)]) await chat(device, message).expect(400)
    await chat('short').expect(400)
    await request(app).post('/api/ai/chat').send({ message: 'Hi' }).expect(400)
    await scan(device, 'selfie').expect(400)
    await scan(device, 'fridge', Buffer.from('not a photo')).expect(400)
    await scan(device, 'fridge', Buffer.concat([JPEG, Buffer.alloc(2 * 1024 * 1024)])).expect(413)
    assert.equal(calls.length, 0)
    assert.equal((await limits(device)).chat.remaining, 5)
})

test('scan sends the photo and returns clean items', async () => {
    gemini = says(JSON.stringify({ items: [{ name: ' Eggs ', confidence: 'high' }, { name: '' }, { name: 'Milk', confidence: '?' }] }))
    const { body } = await scan(randomUUID(), 'receipt').expect(200)
    assert.deepEqual(body, {
        items: [{ name: 'Eggs', confidence: 'high' }, { name: 'Milk', confidence: 'medium' }], remaining: 4, limit: 5
    })
    assert.equal(calls[0].body.contents[0].parts[0].inlineData.data, JPEG.toString('base64'))
    assert.match(calls[0].body.contents[0].parts[1].text, /receipt/)
})

test('without a key the AI is reported as unavailable', async () => {
    delete process.env.GEMINI_API_KEY
    assert.equal((await chat(randomUUID()).expect(503)).body.code, 'unavailable')
})

test('addresses and device ids are not stored readably', async () => {
    const device = randomUUID()
    await chat(device).expect(200)
    const stored = JSON.stringify(await AiUsage.find().lean())
    assert.ok(!stored.includes(device) && !stored.includes(ip))
})
