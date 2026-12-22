import { Document, Schema, model } from 'mongoose'

export interface IngredientDocument extends Document {
    strIngredient: string
    strDescription: string
}

const ingredientsSchema = new Schema<IngredientDocument>({
    strIngredient: { type: String, required: true, unique: true },
    strDescription: { type: String, required: true }
}, { timestamps: true })

export const Ingredient = model<IngredientDocument>('ingredients', ingredientsSchema)
