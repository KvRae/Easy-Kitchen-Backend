import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert'
import { app, request, start, stop } from './helpers'
import { Food } from '../src/models/food'
import { forgetCatalogue } from '../src/services/catalogue'
import { amountOf, calculateNutrition } from '../src/services/ingredientNutrition'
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

const lines = (...items: [string, string][]) => items.map(([name, measure]) => ({ name, measure }))
const BREAD = lines(['Fine Semolina', '250 g'], ['Olive Oil', '50 ml'], ['Melted Butter', '30 g'], ['Sugar', '1 tablespoon'],
    ['Salt', '0.5 teaspoon'], ['Warm Water', '100 ml'])

test('the nutrients of a shared recipe are calculated from its ingredients', () => {
    assert.deepEqual(calculateNutrition(BREAD, 'Mix and cook.', 4),
        { calories: 393, protein: 8, carbs: 48.7, fat: 18.2, fibre: 2.4, sugar: 3.2 })
    // Salt and herbs may be vague
    assert.ok(calculateNutrition([...BREAD, ...lines(['Parsley', 'To taste'], ['Black Pepper', 'To taste'])], '', 4))
})

test('nothing is calculated when an ingredient or an amount that matters is not clear', () => {
    const add = (name: string, measure: string) => calculateNutrition([...BREAD, ...lines([name, measure])], '', 4)
    assert.equal(add('Dragon scales', '100 g'), null)
    assert.equal(add('Chicken', 'To taste'), null)
    assert.equal(add('Rice', '1 pack'), null)
    // Not almonds
    assert.equal(add('Almond Croissant', '100 g'), null)
    assert.equal(calculateNutrition(BREAD, ''), null)
    assert.equal(calculateNutrition(lines(['Olive Oil', '5 l']), '', 1), null)
})

test('amounts are read in the ways people write them', () => {
    const grams = (name: string, measure: string) => {
        const { food, grams: weight } = amountOf({ name, measure })
        return [food, Math.round(weight)]
    }
    assert.deepEqual(grams('Plain Flour', '1 ½ kg'), ['flour', 1500])
    assert.deepEqual(grams('Butter', '4 oz (113 g)'), ['butter', 113])
    assert.deepEqual(grams('Chopped Tomatoes', '2 x 400g cans'), ['tinned tomato', 800])
    assert.deepEqual(grams('Eggs', '2-4'), grams('Eggs', '3'))
    assert.deepEqual(grams('Garlic', '3 cloves'), ['garlic', 12])
    assert.deepEqual(grams('Chickpeas', '1 can'), ['chickpea', 240])
    // "l" is only a litre when it is a word
    assert.notEqual(amountOf({ name: 'Eggs', measure: '3 l\u1ea1p' }).how, 'l')
})

test('a shared recipe is sent with the calculated values, or else with the estimate', async () => {
    const shared = (strMeal: string, items: typeof BREAD, caloriesPerServing = 220) => Food.create({
        ...recipe(strMeal), info: { ...info, servings: 4, caloriesPerServing }, credit: { author: 'Ann', source: 'x', license: 'x' },
        ...Object.fromEntries(items.flatMap(({ name, measure }, i) => [[`strIngredient${i + 1}`, name], [`strMeasure${i + 1}`, measure]]))
    } as never)
    await shared('Shared bread', BREAD)
    await shared('Misread bread', BREAD, 60)
    await shared('Shared secret', lines(['Dragon scales', '1 kg']))
    const { body } = await request(app).get('/api/food').expect(200)
    const infoOf = (name: string) => body.find((food: { strMeal: string }) => food.strMeal === name).info
    assert.deepEqual([infoOf('Shared bread').caloriesPerServing, infoOf('Shared bread').nutrition.protein], [393, 8])
    assert.deepEqual([infoOf('Misread bread').caloriesPerServing, infoOf('Misread bread').nutrition], [60, undefined])
    assert.deepEqual([infoOf('Shared secret').caloriesPerServing, infoOf('Shared secret').nutrition], [220, undefined])
})
