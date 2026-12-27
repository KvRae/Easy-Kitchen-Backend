import { readFileSync } from 'fs'
import path from 'path'
import { FoodDocument } from '../models/food'
import { INGREDIENT_FIELDS } from '../models/ingredientFields'
import { calculateNutrition } from './ingredientNutrition'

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

// Of 1,006 recipes with checked values, 16 are calculated more than a quarter wrong, and the worst of them more than this
const MOST_APART = 2.5

/** Recipes from users aren't in the file. Null keeps the AI's estimate of the calories. */
function sharedNutrition({ credit, info, strInstructions, ...recipe }: Record<string, any>): RecipeNutrition | null {
    if (!credit?.author) return null
    const ingredients = INGREDIENT_FIELDS.filter((field) => field.startsWith('strIngredient') && recipe[field])
        .map((field) => ({ name: String(recipe[field]), measure: String(recipe[field.replace('Ingredient', 'Measure')] ?? '') }))
    const found = calculateNutrition(ingredients, strInstructions ?? '', info?.servings)
    const estimate = info?.caloriesPerServing
    // So far apart, an amount was more likely misread
    if (found && estimate && Math.max(found.calories / estimate, estimate / found.calories) > MOST_APART) return null
    return found
}

/** The recipe as it is sent: the calculated calories replace the estimated ones, so that they match the nutrients. */
export function withNutrition(food: FoodDocument, all = recipeNutrition()) {
    const recipe = food.toJSON()
    const found = all[String(food._id)] ?? sharedNutrition(recipe)
    if (!found) return recipe
    const { calories, servings, ...grams } = found
    return {
        ...recipe,
        info: { ...recipe.info, ...(servings && { servings }), caloriesPerServing: calories, nutrition: grams }
    }
}
