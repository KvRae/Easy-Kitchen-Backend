import { Document, IndexOptions, Schema, model } from 'mongoose'
import { IngredientFields, ingredientFieldsSchema } from './ingredientFields'

// The recipe catalogue shown in the app, in TheMealDB format
export interface FoodDocument extends Document, IngredientFields {
    strMeal: string
    strMealThumb: string
    strArea: string
    strCategory: string
    strInstructions: string
    // Empty when the recipe has no video
    strYoutube: string
    strSource: string
}

export const VIDEO_INDEX = 'strYoutube_unique_when_set'

const foodSchema = new Schema<FoodDocument>({
    strMeal: { type: String, required: true, unique: true },
    strMealThumb: { type: String, required: true },
    strArea: { type: String, required: true },
    strCategory: { type: String, required: true },
    strInstructions: { type: String, required: true },
    strYoutube: { type: String, default: '' },
    strSource: { type: String, required: true },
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
