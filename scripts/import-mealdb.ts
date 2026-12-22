/**
 * Brings the catalogue up to date with TheMealDB: adds missing recipes, ingredients and areas,
 * applies TheMealDB's corrections to existing recipes, and cleans up text and ingredient names.
 * The only entries deleted are the duplicate ingredients listed in ALIASES.
 *
 *   node --import tsx scripts/import-mealdb.ts           # trial run, writes nothing
 *   node --import tsx scripts/import-mealdb.ts --write   # apply the changes
 *   Add --verbose to list each correction.
 *
 * Reads DATABASE_URL from the environment or .env.
 * TheMealDB requires a supporter key for apps published on an app store: set MEALDB_KEY.
 */
import 'dotenv/config'
import mongoose, { Types } from 'mongoose'
import { VIDEO_INDEX } from '../src/models/food'
import { INGREDIENT_FIELDS } from '../src/models/ingredientFields'

type Row = Record<string, string | null | undefined>

const API = `https://www.themealdb.com/api/json/v1/${process.env.MEALDB_KEY || '1'}`
const REQUIRED = ['strMeal', 'strMealThumb', 'strCategory', 'strInstructions', 'strIngredient1']

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
// Ignores case, accents and punctuation: "General Tso's" and "General Tsos" are the same recipe
const nameKey = (value: unknown) =>
    text(value).replace(/ł/gi, 'l').normalize('NFD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

async function fetchMeals(path: string): Promise<Row[]> {
    const response = await fetch(`${API}/${path}`, { signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new Error(`TheMealDB answered ${response.status} for ${path}`)
    const body = await response.json() as { meals: Row[] | null }
    return Array.isArray(body.meals) ? body.meals : []
}

// Other names for a listed ingredient: duplicates, and spellings that match no entry
const ALIASES: Record<string, string> = {
    'egg': 'Eggs',
    'lemons': 'Lemon',
    'tomatoes': 'Tomato',
    'onions': 'Onion',
    'chicken breasts': 'Chicken Breast',
    'buns': 'Bun',
    'carrot': 'Carrots',
    'clove': 'Cloves',
    'gruyere': 'Gruyère',
    'gruyere cheese': 'Gruyère',
    'tomato purée': 'Tomato Puree'
}

const cleanLine = (value: unknown) => text(value).replace(/\s+/g, ' ')
const cleanInstructions = (value: unknown) => text(value)
    .replace(/▢\s*/g, '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?(\r?\n) ?/g, '$1')
    .replace(/(\r?\n){3,}/g, '\r\n\r\n')
    .trim()
// Drops Wikipedia citation marks such as [1] and [citation needed]
const cleanDescription = (value: unknown) => text(value).replace(/\[(\d+|[a-z -]+ needed)\]/gi, '').trim()

function cleanMeal(meal: Row, listed: Map<string, string>): Row {
    const clean: Row = { ...meal, strMeal: cleanLine(meal.strMeal), strInstructions: cleanInstructions(meal.strInstructions) }
    for (const field of ['strCategory', 'strMealThumb', 'strYoutube', 'strSource']) clean[field] = text(meal[field])
    let last = 0
    for (let slot = 1; slot <= 20; slot++) {
        const name = cleanLine(meal[`strIngredient${slot}`])
        clean[`strIngredient${slot}`] = ALIASES[name.toLowerCase()] ?? listed.get(name.toLowerCase()) ?? name
        clean[`strMeasure${slot}`] = cleanLine(meal[`strMeasure${slot}`])
        if (clean[`strMeasure${slot}`]) last = slot
    }
    // The app drops empty measures and pairs the rest by position, so a gap would shift them
    for (let slot = 1; slot < last; slot++) {
        if (clean[`strIngredient${slot}`] && !clean[`strMeasure${slot}`]) clean[`strMeasure${slot}`] = 'as needed'
    }
    return clean
}

const SCALARS = ['strCategory', 'strInstructions', 'strMealThumb', 'strYoutube', 'strSource']

// The fields of `food` that TheMealDB has since corrected
function corrections(food: Row, meal: Row | undefined, area: string, listed: Map<string, string>): Row {
    const target = cleanMeal(food, listed)
    if (meal) {
        // An empty value upstream never erases ours
        for (const field of SCALARS) if (meal[field]) target[field] = meal[field]
        // Ingredients and measures go together, so they are replaced as a whole
        if (meal.strIngredient1) for (const field of INGREDIENT_FIELDS) target[field] = meal[field]
    }
    if (area !== 'Unknown' && ['', 'Unknown'].includes(text(food.strArea))) target.strArea = area
    const set: Row = {}
    for (const field of ['strMeal', 'strArea', ...SCALARS, ...INGREDIENT_FIELDS]) {
        if (target[field] !== (food[field] ?? '')) set[field] = target[field]
    }
    return set
}

async function main() {
    const write = process.argv.includes('--write')
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('DATABASE_URL is not set')

    // Some recipes give a country ("Norway") where the catalogue uses an adjective ("Norwegian")
    const adjectives = new Map<string, string>()
    for (const { strCountry, strArea } of await fetchMeals('list.php?a=list')) {
        if (text(strCountry) && text(strArea)) adjectives.set(text(strCountry), text(strArea))
    }
    // The app shows no cuisine for 'Unknown'
    const areaOf = (meal: Row) => {
        const area = text(meal.strArea) || text(meal.strCountry)
        return adjectives.get(area) ?? (area || 'Unknown')
    }

    const meals = new Map<string, Row>()
    const letters = [...'abcdefghijklmnopqrstuvwxyz']
    while (letters.length) {
        const pages = await Promise.all(letters.splice(0, 4).map((letter) => fetchMeals(`search.php?f=${letter}`)))
        for (const meal of pages.flat()) meals.set(text(meal.idMeal), meal)
    }
    const upstreamIngredients = await fetchMeals('list.php?i=list')

    await mongoose.connect(url, { useNewUrlParser: true, useUnifiedTopology: true })
    // The driver is used directly because the Mongoose models would drop strImageSource and
    // reject empty descriptions, and the Android app needs every field present, even when null
    const { db } = mongoose.connection
    const foods = db.collection('foods')
    const ingredients = db.collection('ingredients')
    const areas = db.collection('areas')
    const existing = await foods.find().toArray()

    const storedIngredients = await ingredients.find().toArray()
    const listed = new Map<string, string>()
    for (const item of [...upstreamIngredients, ...storedIngredients]) {
        const name = text(item.strIngredient)
        if (name && !ALIASES[name.toLowerCase()]) listed.set(name.toLowerCase(), name)
    }

    // Recipes
    const byName = new Map<string, Row>(existing.map((food) => [nameKey(food.strMeal), food]))
    const videos = new Set(existing.map((food) => text(food.strYoutube)))
    const images = new Set(existing.map((food) => text(food.strMealThumb)))
    const added: Row[] = []
    const updates: { id: Types.ObjectId, name: string, set: Row }[] = []
    const skipped: string[] = []
    const matched = new Set<Row>()
    for (const raw of meals.values()) {
        const meal = cleanMeal(raw, listed)
        const name = text(meal.strMeal)
        const food = byName.get(nameKey(name))
        if (food) {
            // A different spelling is a separate upstream entry for the same dish: leave ours alone
            if (text(food.strMeal).toLowerCase() !== name.toLowerCase()) continue
            matched.add(food)
            const set = corrections(food, meal, areaOf(meal), listed)
            if (set.strYoutube && videos.has(set.strYoutube)) delete set.strYoutube
            if (set.strMealThumb && images.has(set.strMealThumb)) delete set.strMealThumb
            if (Object.keys(set).length) updates.push({ id: food._id as unknown as Types.ObjectId, name, set })
            continue
        }
        const video = text(meal.strYoutube)
        const image = text(meal.strMealThumb)
        const missing = REQUIRED.filter((field) => !text(meal[field]))
        if (missing.length) { skipped.push(`${name}: missing ${missing.join(', ')}`); continue }
        if (video && videos.has(video)) { skipped.push(`${name}: video used by another recipe`); continue }
        if (images.has(image)) { skipped.push(`${name}: image used by another recipe`); continue }

        const document: Row = {
            strMeal: name,
            strCategory: text(meal.strCategory),
            strArea: areaOf(meal),
            strInstructions: text(meal.strInstructions),
            strMealThumb: image,
            strYoutube: video,
            strSource: text(meal.strSource),
            strImageSource: text(meal.strImageSource) || null
        }
        for (const field of INGREDIENT_FIELDS) document[field] = text(meal[field])
        added.push(document)
        byName.set(nameKey(name), document)
        videos.add(video)
        images.add(image)
    }

    // Recipes TheMealDB doesn't have still get cleaned
    for (const food of existing as unknown as Row[]) {
        if (matched.has(food)) continue
        const set = corrections(food, undefined, 'Unknown', listed)
        if (Object.keys(set).length) {
            updates.push({ id: food._id as unknown as Types.ObjectId, name: text(food.strMeal), set })
        }
    }

    // Ingredients: names are compared without case, since recipes and TheMealDB vary in it
    const known = new Map<string, { _id?: Types.ObjectId, strDescription?: string | null }>(storedIngredients
        .map((item) => [text(item.strIngredient).toLowerCase(), item]))
    const newIngredients: Row[] = []
    const descriptions: { id: Types.ObjectId, name: string, description: string | null }[] = []
    for (const item of upstreamIngredients) {
        const name = text(item.strIngredient)
        const description = cleanDescription(item.strDescription)
        const current = known.get(name.toLowerCase())
        if (!name || ALIASES[name.toLowerCase()]) continue
        if (!current) {
            const document = { strIngredient: name, strDescription: description || null }
            newIngredients.push(document)
            known.set(name.toLowerCase(), document)
        } else if (current._id && (description || null) !== (current.strDescription ?? null)
            && (description || !text(current.strDescription))) {
            descriptions.push({ id: current._id, name, description: description || null })
        }
    }

    const duplicates = storedIngredients.filter((item) => ALIASES[text(item.strIngredient).toLowerCase()]
        && text(item.strIngredient) !== ALIASES[text(item.strIngredient).toLowerCase()])

    // Areas: every cuisine that has a recipe
    const knownAreas = new Set((await areas.find().toArray()).map((item) => text(item.strArea)))
    const usedAreas = new Set([...existing, ...added, ...updates.map(({ set }) => set)]
        .map((food) => text(food.strArea)).filter(Boolean))
    const newAreas = [...usedAreas].filter((area) => !knownAreas.has(area)).sort()

    console.log(`Recipes: ${existing.length} now, ${added.length} to add, ${updates.length} to correct`)
    const changed: Record<string, number> = {}
    for (const { name, set } of updates) {
        const food = byName.get(nameKey(name))!
        for (const [field, value] of Object.entries(set)) {
            // Only list differences that aren't spacing or capitals
            const same = text(food[field]).replace(/\s+/g, '').toLowerCase() === text(value).replace(/\s+/g, '').toLowerCase()
            const label = field.replace(/\d+$/, '') + (same ? ' (spacing or capitals)' : '')
            changed[label] = (changed[label] || 0) + 1
            if (!same && process.argv.includes('--verbose')) {
                console.log(`  ${name}: ${field}: "${text(food[field]).slice(0, 40)}" -> "${text(value).slice(0, 40)}"`)
            }
        }
    }
    console.log('Fields to correct:', JSON.stringify(changed))
    for (const line of skipped) console.log(`  skipped ${line}`)
    console.log(`Ingredients: ${newIngredients.length} to add, ${descriptions.length} descriptions to update,`,
        `${duplicates.length} duplicates to remove: ${duplicates.map((item) => item.strIngredient).join(', ')}`)
    console.log(`Areas: ${newAreas.length} to add: ${newAreas.join(' | ')}`)

    if (!write) {
        console.log('Trial run, nothing was written. Add --write to apply.')
        return
    }

    // Replace the old index, which allowed only one recipe without a video
    await foods.createIndex(
        { strYoutube: 1 },
        { name: VIDEO_INDEX, unique: true, partialFilterExpression: { strYoutube: { $gt: '' } } }
    )
    if (await foods.indexExists('strYoutube_1')) await foods.dropIndex('strYoutube_1')

    if (newIngredients.length) await ingredients.insertMany(newIngredients)
    for (const { id, description } of descriptions) {
        await ingredients.updateOne({ _id: id }, { $set: { strDescription: description } })
    }
    if (newAreas.length) await areas.insertMany(newAreas.map((strArea) => ({ strArea })))
    if (added.length) await foods.insertMany(added)
    if (updates.length) {
        await foods.bulkWrite(updates.map(({ id, set }) => ({ updateOne: { filter: { _id: id }, update: { $set: set } } })))
    }
    // Last, once no recipe uses them
    if (duplicates.length) await ingredients.deleteMany({ _id: { $in: duplicates.map((item) => item._id) } })
    console.log('Done:', await foods.countDocuments(), 'recipes,',
        await ingredients.countDocuments(), 'ingredients,', await areas.countDocuments(), 'areas')
}

main()
    .catch((error) => { console.error(error); process.exitCode = 1 })
    .finally(() => mongoose.disconnect())
