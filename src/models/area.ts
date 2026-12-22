import { Document, Schema, model } from 'mongoose'

export interface AreaDocument extends Document {
    strArea: string
    strAreaThumb?: string
}

const areaSchema = new Schema<AreaDocument>({
    strArea: { type: String, required: true, unique: true },
    strAreaThumb: { type: String }
}, { timestamps: true })

export const Area = model<AreaDocument>('area', areaSchema)
