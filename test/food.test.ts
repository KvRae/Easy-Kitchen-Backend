import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert'
import { app, request, start, stop } from './helpers'
import { Food } from '../src/models/food'
import { forgetCatalogue, REFRESH_AFTER } from '../src/services/catalogue'

before(start)
after(stop)
beforeEach(forgetCatalogue)

const recipe = (strMeal: string) => ({
    strMeal, strMealThumb: `https://example.com/${strMeal}.jpg`, strArea: 'Tunisian', strCategory: 'Side',
    strInstructions: 'Cook.', strSource: 'https://example.com', strIngredient1: 'Eggs', strMeasure1: '2'
})
const info = { prepMinutes: 5, cookMinutes: 10, totalMinutes: 15, difficulty: 'Easy', servings: 2, caloriesPerServing: 300 }
const credit = {
    source: 'Wikibooks Cookbook', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    changes: 'Reformatted', photoAuthor: 'Someone', photoLicense: 'CC BY 2.0',
    photoLicenseUrl: 'https://creativecommons.org/licenses/by/2.0/', photoPage: 'https://commons.wikimedia.org/wiki/File:X.jpg'
}

test('recipes come with their info and credit', async () => {
    await Food.create({ ...recipe('Credited'), info, credit } as never)
    const { body } = await request(app).get('/api/food').expect(200)
    const found = body.find((food: { strMeal: string }) => food.strMeal === 'Credited')
    assert.deepEqual(found.info, info)
    assert.deepEqual(found.credit, credit)
})

test('recipes without info or credit have neither field', async () => {
    await Food.create(recipe('Plain') as never)
    const { body } = await request(app).get('/api/food').expect(200)
    const found = body.find((food: { strMeal: string }) => food.strMeal === 'Plain')
    assert.ok(!('info' in found) && !('credit' in found))
})

test('a credit must name its source and licence', async () => {
    await assert.rejects(Food.create({ ...recipe('Uncredited'), credit: { source: 'Wikibooks' } } as never), /license/)
})

const names = (body: { strMeal: string }[]) => body.map((food) => food.strMeal)

test('the full list is the same as in the database, compressed, and not sent again until it changes', async () => {
    const first = await request(app).get('/api/food').set('Accept-Encoding', 'gzip').expect(200)
    assert.equal(first.headers['content-encoding'], 'gzip')
    assert.deepEqual(first.body, JSON.parse(JSON.stringify(await Food.find())))
    const plain = await request(app).get('/api/food').set('Accept-Encoding', 'identity').expect(200)
    assert.deepEqual(plain.body, first.body)
    await request(app).get('/api/food').set('If-None-Match', first.headers.etag).expect(304)

    await Food.create(recipe('Newer') as never)
    forgetCatalogue()
    const changed = await request(app).get('/api/food').set('If-None-Match', first.headers.etag).expect(200)
    assert.ok(names(changed.body).includes('Newer'))
})

test('the database is read once, and again when the list is getting old', async (t) => {
    const find = t.mock.method(Food, 'find')
    await Promise.all([1, 2, 3].map(() => request(app).get('/api/food').expect(200)))
    await request(app).get('/api/food').expect(200)
    assert.equal(find.mock.callCount(), 1)

    await Food.create(recipe('Added by a script') as never)
    const now = Date.now()
    t.mock.method(Date, 'now', () => now + REFRESH_AFTER + 1000)
    const old = await request(app).get('/api/food').expect(200)
    assert.ok(!names(old.body).includes('Added by a script'))
    assert.equal(find.mock.callCount(), 2)
    let found = false
    for (let i = 0; i < 50 && !found; i++) {
        await new Promise((resolve) => setTimeout(resolve, 20))
        found = names((await request(app).get('/api/food').expect(200)).body).includes('Added by a script')
    }
    assert.ok(found)
})

test('a failed renewal keeps the recipes in memory', async (t) => {
    await request(app).get('/api/food').expect(200)
    t.mock.method(console, 'error', () => {})
    t.mock.method(Food, 'find', async () => { throw new Error('database down') })
    const now = Date.now()
    t.mock.method(Date, 'now', () => now + REFRESH_AFTER + 1000)
    await request(app).get('/api/food').expect(200)
    const { body } = await request(app).get('/api/food').expect(200)
    assert.ok(body.length > 0)
})

test('pages follow the order of the full list', async () => {
    const { body: all } = await request(app).get('/api/food').expect(200)
    const first = await request(app).get('/api/food?page=1&limit=2').expect(200)
    const second = await request(app).get('/api/food?page=2&limit=2').expect(200)
    assert.deepEqual([...first.body, ...second.body], all.slice(0, 4))
    assert.equal(first.headers['x-total-count'], String(all.length))
    assert.deepEqual((await request(app).get('/api/food?page=999').expect(200)).body, [])
    for (const query of ['page=0', 'page=x', 'limit=0', 'limit=101', 'limit=-1', 'page=1&page=2']) {
        await request(app).get(`/api/food?${query}`).expect(400)
    }
})
