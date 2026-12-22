/**
 * Estimates time, difficulty, servings and calories for recipes that have no `info` yet, and stores
 * them on the recipe, so the app doesn't ask the AI again for every user.
 *
 *   node --import tsx scripts/estimate-recipe-info.ts --limit 15   # estimate and print, writes nothing
 *   node --import tsx scripts/estimate-recipe-info.ts --write      # estimate all and store them
 *
 * Reads DATABASE_URL and GEMINI_API_KEY from the environment or .env.
 * The app uses the same Gemini quota (20 requests a day on the free plan), so use --limit there:
 * one request covers 15 recipes. The run stops as soon as the quota is reached.
 * Each batch is stored as soon as it is ready, so an interrupted run can simply be started again.
 */
import 'dotenv/config'
import mongoose, { Types } from 'mongoose'

const MODEL = 'gemini-2.5-flash-lite' // the one the app uses
const BATCH = 15
const PARALLEL = 3
const DIFFICULTIES = ['Easy', 'Medium', 'Hard']

type Food = Record<string, string | null> & { _id: Types.ObjectId }
interface Info {
    prepMinutes: number
    cookMinutes: number
    totalMinutes: number
    difficulty: string
    servings: number
    caloriesPerServing: number
}

class QuotaError extends Error {}

const INSTRUCTIONS = `You are a culinary analyst. For each recipe, estimate realistic home-cook values.
Use times and servings stated in the recipe when there are any.
prepMinutes is hands-on preparation, cookMinutes is time on the heat or in the oven.
totalMinutes also includes marinating, resting, rising or chilling time.
servings follows from the ingredient quantities.
caloriesPerServing is the calories of all ingredients divided by servings; oil used for deep frying is mostly not absorbed.
Return one entry per recipe, with its number.`

const integer = { type: 'INTEGER' }
const SCHEMA = {
    type: 'ARRAY',
    items: {
        type: 'OBJECT',
        properties: {
            recipe: integer, prepMinutes: integer, cookMinutes: integer, totalMinutes: integer,
            difficulty: { type: 'STRING', enum: DIFFICULTIES }, servings: integer, caloriesPerServing: integer
        },
        required: ['recipe', 'prepMinutes', 'cookMinutes', 'totalMinutes', 'difficulty', 'servings', 'caloriesPerServing']
    }
}

function describe(food: Food, number: number): string {
    const ingredients: string[] = []
    for (let slot = 1; slot <= 20; slot++) {
        if (food[`strIngredient${slot}`]) {
            ingredients.push(`${food[`strMeasure${slot}`] ?? ''} ${food[`strIngredient${slot}`]}`.trim())
        }
    }
    return `Recipe ${number}: ${food.strMeal} (${food.strCategory}, ${food.strArea})\n`
        + `Ingredients: ${ingredients.join('; ')}\nInstructions: ${(food.strInstructions ?? '').slice(0, 2000)}`
}

// The same limits as the app, which drops values outside them
function valid(info: Info): boolean {
    const within = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max
    return within(info.prepMinutes, 0, 1440) && within(info.cookMinutes, 0, 1440) && within(info.totalMinutes, 1, 14 * 1440)
        && within(info.servings, 1, 50) && within(info.caloriesPerServing, 10, 5000) && DIFFICULTIES.includes(info.difficulty)
}

async function estimate(foods: Food[], key: string): Promise<Map<Food, Info>> {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        signal: AbortSignal.timeout(90_000),
        body: JSON.stringify({
            systemInstruction: { parts: [{ text: INSTRUCTIONS }] },
            contents: [{ role: 'user', parts: [{ text: foods.map((food, i) => describe(food, i + 1)).join('\n\n') }] }],
            generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.2 }
        })
    })
    if (!response.ok) {
        const { error } = await response.json().catch(() => ({ error: undefined })) as { error?: { message?: string } }
        if (response.status === 429) throw new QuotaError('Gemini quota reached')
        throw new Error(`Gemini answered ${response.status}: ${error?.message?.split('\n')[0] ?? ''}`)
    }
    const body = await response.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[] }
    const rows = JSON.parse(body.candidates?.[0]?.content?.parts?.[0]?.text ?? '[]') as (Info & { recipe: number })[]
    const result = new Map<Food, Info>()
    for (const { recipe, ...info } of rows) {
        const food = foods[recipe - 1]
        if (!food) continue
        info.totalMinutes = Math.max(info.totalMinutes, info.prepMinutes + info.cookMinutes)
        if (valid(info)) result.set(food, info)
    }
    return result
}

async function main() {
    const write = process.argv.includes('--write')
    const limitAt = process.argv.indexOf('--limit')
    const limit = limitAt > 0 ? Number(process.argv[limitAt + 1]) : 0
    const { DATABASE_URL: url, GEMINI_API_KEY: key } = process.env
    if (!url || !key) throw new Error('DATABASE_URL and GEMINI_API_KEY must be set')

    await mongoose.connect(url, { useNewUrlParser: true, useUnifiedTopology: true })
    const collection = mongoose.connection.db.collection('foods')
    const foods = await collection.find({ info: { $exists: false } }).limit(limit).toArray() as unknown as Food[]
    const batches: Food[][] = []
    for (let i = 0; i < foods.length; i += BATCH) batches.push(foods.slice(i, i + BATCH))
    console.log(`${foods.length} recipes without info, ${batches.length} requests`)

    let done = 0
    await Promise.all(Array.from({ length: PARALLEL }, async () => {
        for (let batch = batches.shift(); batch; batch = batches.shift()) {
            for (let attempt = 1; ; attempt++) {
                try {
                    const infos = await estimate(batch, key)
                    if (write && infos.size) {
                        await collection.bulkWrite([...infos].map(([food, info]) => (
                            { updateOne: { filter: { _id: food._id }, update: { $set: { info } } } }
                        )))
                    } else {
                        for (const [food, info] of infos) console.log(`${food.strMeal}: ${JSON.stringify(info)}`)
                    }
                    done += infos.size
                    break
                } catch (error) {
                    if (error instanceof QuotaError) {
                        console.error(`${error.message}, stopping. Run again later to continue.`)
                        batches.length = 0
                        break
                    }
                    if (attempt === 3) { console.error(`Skipped a batch: ${(error as Error).message}`); break }
                    await new Promise((resolve) => setTimeout(resolve, attempt * 15_000))
                }
            }
        }
    }))
    console.log(`${done} of ${foods.length} estimated${write ? ' and stored' : ', nothing was written'}`)
}

main()
    .catch((error) => { console.error(error); process.exitCode = 1 })
    .finally(() => mongoose.disconnect())
