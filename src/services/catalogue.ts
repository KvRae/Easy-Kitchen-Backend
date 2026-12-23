import { Food } from '../models/food'
import { withNutrition } from './nutrition'
import { PreparedJson, prepareJson } from './prepared'

/**
 * The recipe catalogue, kept in memory: reading 1,400 recipes from the database takes seconds, and
 * they only change when a script is run. A change in the database is picked up within REFRESH_AFTER.
 */
interface Catalogue {
    all: PreparedJson
    /** Each recipe as JSON, in the order of the full list. */
    recipes: string[]
    loadedAt: number
}

export const REFRESH_AFTER = 5 * 60_000

let catalogue: Catalogue | undefined
let loading: Promise<Catalogue> | undefined

async function load(): Promise<Catalogue> {
    const recipes = (await Food.find()).map((food) => JSON.stringify(withNutrition(food)))
    // An empty list is not kept: it more likely means that something is wrong than that there are no recipes
    const loaded = { all: prepareJson(`[${recipes.join(',')}]`), recipes, loadedAt: Date.now() }
    if (recipes.length) catalogue = loaded
    return loaded
}

/** Requests that arrive during a load share it. */
function reload(): Promise<Catalogue> {
    loading ??= load().finally(() => { loading = undefined })
    return loading
}

/** The catalogue in memory. When it is getting old it is still sent at once, and renewed for the next request. */
export async function getCatalogue(): Promise<Catalogue> {
    if (!catalogue) return reload()
    if (Date.now() - catalogue.loadedAt > REFRESH_AFTER) {
        reload().catch((error) => console.error('Could not renew the recipes in memory:', error.message))
    }
    return catalogue
}

export function forgetCatalogue() {
    catalogue = undefined
}

export const page = ({ recipes }: Catalogue, number: number, size: number) =>
    `[${recipes.slice((number - 1) * size, number * size).join(',')}]`
