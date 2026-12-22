import { test, before, after } from 'node:test'
import assert from 'node:assert'
import { app, request, start, stop } from './helpers'
import { Food } from '../src/models/food'

before(start)
after(stop)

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
