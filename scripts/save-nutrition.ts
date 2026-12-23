/**
 * Saves the calculated calories, servings and nutrients of nutrition/recipes.json in the recipes' info.
 * The API already adds them when it sends a recipe; this keeps the database the same.
 *
 *   node --import tsx scripts/save-nutrition.ts           # trial run, writes nothing
 *   node --import tsx scripts/save-nutrition.ts --write   # apply the changes
 *
 * Reads DATABASE_URL from the environment or .env. With --write, the old info is saved first in
 * recipe-nutrition-backup-<time>.json.
 */
import 'dotenv/config'
import { writeFileSync } from 'fs'
import { isDeepStrictEqual } from 'util'
import mongoose from 'mongoose'
import { recipeNutrition } from '../src/services/nutrition'

async function main() {
    const write = process.argv.includes('--write')
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('DATABASE_URL is not set')

    await mongoose.connect(url, { useNewUrlParser: true, useUnifiedTopology: true })
    const foods = mongoose.connection.collection('foods')
    const all = recipeNutrition()
    const recipes = await foods.find({}, { projection: { strMeal: 1, info: 1 } }).toArray()
    const found = new Set(recipes.map((recipe) => String(recipe._id)))
    const missing = Object.keys(all).filter((id) => !found.has(id))

    const updates = recipes.flatMap(({ _id, strMeal, info }) => {
        const known = all[String(_id)]
        if (!known) return []
        const { calories, servings, ...nutrition } = known
        const set = { ...info, ...(servings && { servings }), caloriesPerServing: calories, nutrition }
        return isDeepStrictEqual(set, info) ? [] : [{ _id, strMeal, info, set }]
    })

    console.log(`${recipes.length} recipes in the database, ${updates.length} to update, ${missing.length} not found`)
    if (!write) {
        console.log('Trial run, nothing was written. Add --write to apply.')
    } else if (updates.length) {
        const file = `recipe-nutrition-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
        writeFileSync(file, JSON.stringify(updates.map(({ _id, strMeal, info }) => ({ id: _id, name: strMeal, info })), null, 1))
        const result = await foods.bulkWrite(updates.map(({ _id, set }) => ({
            updateOne: {
                filter: { _id },
                update: { $set: Object.fromEntries(Object.entries(set).map(([key, value]) => [`info.${key}`, value])) }
            }
        })))
        console.log(`Updated ${result.modifiedCount} recipes. The old values are in ${file}`)
    }
    await mongoose.disconnect()
    if (missing.length) process.exitCode = 1
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
