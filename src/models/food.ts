import { Document, IndexOptions, Schema, model } from 'mongoose'
import { IngredientFields, ingredientFieldsSchema } from './ingredientFields'

// Time, difficulty and calories. The values are estimates.
export interface RecipeInfo {
    prepMinutes?: number
    cookMinutes?: number
    totalMinutes?: number
    difficulty?: 'Easy' | 'Medium' | 'Hard'
    servings?: number
    caloriesPerServing?: number
    /** Grams per serving. */
    nutrition?: { protein: number, carbs: number, fat: number, fibre: number, sugar: number }
}

// Who to credit for recipes under licences that require it. The app must show this.
export interface RecipeCredit {
    // The username of whoever shared the recipe. Only for community recipes.
    author?: string
    source: string
    license: string
    licenseUrl?: string
    changes?: string
    photoAuthor?: string
    photoLicense?: string
    photoLicenseUrl?: string
    photoPage?: string
}

// The recipe catalogue shown in the app, in TheMealDB format
export interface FoodDocument extends Document, IngredientFields {
    strMeal: string
    // Empty when a community recipe has no picture
    strMealThumb: string
    strImageSource?: string
    strArea: string
    strCategory: string
    strInstructions: string
    // Empty when the recipe has no video
    strYoutube: string
    strSource: string
    info?: RecipeInfo
    credit?: RecipeCredit
}

export const VIDEO_INDEX = 'strYoutube_unique_when_set'

// Separate schemas, so that recipes without these fields don't get empty ones
const nutritionSchema = new Schema({ protein: Number, carbs: Number, fat: Number, fibre: Number, sugar: Number }, { _id: false })

const infoSchema = new Schema<RecipeInfo>({
    prepMinutes: Number,
    cookMinutes: Number,
    totalMinutes: Number,
    difficulty: { type: String, enum: ['Easy', 'Medium', 'Hard'] },
    servings: Number,
    caloriesPerServing: Number,
    nutrition: nutritionSchema
}, { _id: false })

const creditSchema = new Schema<RecipeCredit>({
    author: String,
    source: { type: String, required: true },
    license: { type: String, required: true },
    licenseUrl: String,
    changes: String,
    photoAuthor: String,
    photoLicense: String,
    photoLicenseUrl: String,
    photoPage: String
}, { _id: false })

// Mongoose counts an empty text as missing, and community recipes may have no picture and no web page
const fromCatalogue = function (this: FoodDocument) { return !this.credit?.author }

const foodSchema = new Schema<FoodDocument>({
    strMeal: { type: String, required: true, unique: true },
    strMealThumb: { type: String, required: fromCatalogue },
    strImageSource: String,
    strArea: { type: String, required: true },
    strCategory: { type: String, required: true },
    strInstructions: { type: String, required: true },
    strYoutube: { type: String, default: '' },
    strSource: { type: String, required: fromCatalogue },
    info: infoSchema,
    credit: creditSchema,
    ...ingredientFieldsSchema()
}, { timestamps: true })

// Two recipes can't share a video, but any number can have none.
// Named so that it can coexist with, and then replace, the older strYoutube_1 index.
foodSchema.index(
    { strYoutube: 1 },
    // The cast is needed because Mongoose 5's types don't list `name`
    { name: VIDEO_INDEX, unique: true, partialFilterExpression: { strYoutube: { $gt: '' } } } as IndexOptions
)

export const Food = model<FoodDocument>('foods', foodSchema)
