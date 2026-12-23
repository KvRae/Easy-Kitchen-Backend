import { readFileSync } from 'fs'
import path from 'path'
import { FoodDocument } from '../models/food'

/** Per serving: kcal and grams. */
export interface RecipeNutrition {
    calories: number
    protein: number
    carbs: number
    fat: number
    fibre: number
    sugar: number
    /** Only when it differs from the number in the database. */
    servings?: number
}

export const NUTRITION_PATH = path.join(__dirname, '..', '..', 'nutrition', 'recipes.json')

// Worked out from the ingredients and kept in a file, by recipe id, so that the database stays as it is.
// Recipes that don't say how much of the main ingredients to use are not in it.
let nutrition: Record<string, RecipeNutrition> | undefined

export const recipeNutrition = (): Record<string, RecipeNutrition> =>
    nutrition ??= JSON.parse(readFileSync(NUTRITION_PATH, 'utf8')) as Record<string, RecipeNutrition>

/** The recipe as it is sent: the calculated calories replace the estimated ones, so that they match the nutrients. */
export function withNutrition(food: FoodDocument, all = recipeNutrition()) {
    const recipe = food.toJSON()
    const found = all[String(food._id)]
    if (!found) return recipe
    const { calories, servings, ...grams } = found
    return {
        ...recipe,
        info: { ...recipe.info, ...(servings && { servings }), caloriesPerServing: calories, nutrition: grams }
    }
}
