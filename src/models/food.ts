import { Document, Schema, model } from 'mongoose'
import { IngredientFields, ingredientFieldsSchema } from './ingredientFields'

// The recipe catalogue shown in the app, in TheMealDB format
export interface FoodDocument extends Document, IngredientFields {
    strMeal: string
    strMealThumb: string
    strArea: string
    strCategory: string
    strInstructions: string
    strYoutube: string
    strSource: string
}

const foodSchema = new Schema<FoodDocument>({
    strMeal: { type: String, required: true, unique: true },
    strMealThumb: { type: String, required: true },
    strArea: { type: String, required: true },
    strCategory: { type: String, required: true },
    strInstructions: { type: String, required: true },
    strYoutube: { type: String, required: true, unique: true },
    strSource: { type: String, required: true },
    ...ingredientFieldsSchema()
}, { timestamps: true })

export const Food = model<FoodDocument>('foods', foodSchema)
