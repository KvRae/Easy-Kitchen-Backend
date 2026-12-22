import { Document, Schema, model } from 'mongoose'

export interface CategoryDocument extends Document {
    strCategory: string
    strCategoryThumb: string
    strCategoryDescription?: string
}

const categorySchema = new Schema<CategoryDocument>({
    strCategory: { type: String, required: true, unique: true },
    strCategoryThumb: { type: String, required: true, unique: true },
    strCategoryDescription: { type: String }
}, { timestamps: true })

export const Category = model<CategoryDocument>('categories', categorySchema)
