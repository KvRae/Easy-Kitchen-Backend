/**
 * Applies the food safety corrections in recipe-corrections.json to the recipes.
 * Run it again after import-mealdb.ts, which brings back TheMealDB's own text.
 *
 *   node --import tsx scripts/correct-recipes.ts           # trial run, writes nothing
 *   node --import tsx scripts/correct-recipes.ts --write   # apply the changes
 *
 * Reads DATABASE_URL from the environment or .env. With --write, the old text is saved first in
 * recipe-corrections-backup-<time>.json.
 */
import 'dotenv/config'
import { readFileSync, writeFileSync } from 'fs'
import path from 'path'
import mongoose, { Types } from 'mongoose'

interface Correction { id: string, name: string, why: string, steps: { step: number, en: [string, string] }[] }

const NOTE = 'food safety corrected'

async function main() {
    const write = process.argv.includes('--write')
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('DATABASE_URL is not set')
    const corrections: Correction[] = JSON.parse(readFileSync(path.join(__dirname, 'recipe-corrections.json'), 'utf8'))

    await mongoose.connect(url, { useNewUrlParser: true, useUnifiedTopology: true })
    const foods = mongoose.connection.collection('foods')
    const backup: object[] = []
    const updates: { id: Types.ObjectId, old: string, set: Record<string, string> }[] = []
    let problems = 0

    for (const { id, name, steps } of corrections) {
        const recipe = await foods.findOne({ _id: mongoose.mongo.ObjectId.createFromHexString(id) })
        if (!recipe) {
            problems++
            console.log(`NOT FOUND  ${name}`)
            continue
        }
        const old: string = recipe.strInstructions
        let text = old
        for (const { step, en: [before, after] } of steps) {
            if (text.includes(after)) continue
            if (text.split(before).length !== 2) {
                problems++
                console.log(`NO MATCH   ${name}, step ${step}: the text is not what was expected, left as it is`)
                continue
            }
            // A function, so that "$" in the text has no special meaning
            text = text.replace(before, () => after)
        }
        if (text === old) {
            console.log(`no change  ${name}`)
            continue
        }
        console.log(`correct    ${name}`)
        const set: Record<string, string> = { strInstructions: text }
        // The licences ask to say what was changed
        const changes: string | undefined = recipe.credit?.changes
        if (changes && !changes.includes(NOTE)) set['credit.changes'] = `${changes}; ${NOTE}`
        backup.push({ id, name, strInstructions: old, changes })
        updates.push({ id: recipe._id, old, set })
    }

    console.log(`\n${updates.length} recipes to correct, ${problems} problems`)
    if (!write) {
        console.log('Trial run, nothing was written. Add --write to apply.')
    } else if (updates.length) {
        const file = `recipe-corrections-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
        writeFileSync(file, JSON.stringify(backup, null, 1))
        const result = await foods.bulkWrite(updates.map(({ id, old, set }) => (
            { updateOne: { filter: { _id: id, strInstructions: old }, update: { $set: set } } }
        )))
        console.log(`Corrected ${result.modifiedCount} recipes. The old text is in ${file}`)
    }
    await mongoose.disconnect()
    if (problems) process.exitCode = 1
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
