import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert'
import { app, request, start, stop } from './helpers'
import { Food } from '../src/models/food'
import { forgetCatalogue } from '../src/services/catalogue'
import { recipeNutrition } from '../src/services/nutrition'

before(start)
after(stop)
beforeEach(forgetCatalogue)

const info = { prepMinutes: 5, cookMinutes: 10, totalMinutes: 15, difficulty: 'Easy', servings: 99, caloriesPerServing: 9 }
const recipe = (strMeal: string) => ({
    strMeal, strMealThumb: 'https://example.com/a.jpg', strArea: 'Tunisian', strCategory: 'Side',
    strInstructions: 'Cook.', strSource: 'https://example.com', strIngredient1: 'Eggs', strMeasure1: '2', info
})

test('every value in the file is possible, and the grams add up to about the calories', () => {
    const entries = Object.entries(recipeNutrition())
    assert.ok(entries.length > 1300)
    for (const [id, n] of entries) {
        assert.match(id, /^[0-9a-f]{24}$/)
        for (const value of [n.calories, n.protein, n.carbs, n.fat, n.fibre, n.sugar]) assert.ok(Number.isFinite(value) && value >= 0, id)
        assert.ok(Number.isInteger(n.calories) && n.calories < 2000, `${id}: ${n.calories} kcal`)
        assert.ok(n.sugar <= n.carbs, id)
        const fromGrams = n.protein * 4 + n.carbs * 4 + n.fat * 9
        assert.ok(Math.abs(fromGrams - n.calories) <= Math.max(60, n.calories * 0.25), `${id}: ${fromGrams} and ${n.calories}`)
        if (n.servings !== undefined) assert.ok(Number.isInteger(n.servings) && n.servings > 0, id)
    }
})

test('a recipe is sent with its nutrients, in the list and alone', async () => {
    const [id, { calories, servings, ...grams }] = Object.entries(recipeNutrition()).find(([, n]) => n.servings)!
    await Food.create({ _id: id, ...recipe('Known') } as never)
    await Food.create(recipe('Unknown') as never)
    const { body } = await request(app).get('/api/food').expect(200)
    const find = (name: string) => body.find((food: { strMeal: string }) => food.strMeal === name)
    assert.deepEqual(find('Known').info, { ...info, servings, caloriesPerServing: calories, nutrition: grams })
    assert.deepEqual(find('Unknown').info, info)

    const alone = await request(app).get(`/api/food/${id}`).expect(200)
    assert.deepEqual(alone.body, find('Known'))
})
