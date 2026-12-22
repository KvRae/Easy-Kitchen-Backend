import { Document, Schema, model } from 'mongoose'

// How many AI requests one device, network or the whole app made on one day.
// Kept in the database because the server restarts whenever it has been idle.
export interface AiUsageDocument extends Document<string> {
    _id: string
    count: number
    expiresAt: Date
}

const aiUsageSchema = new Schema<AiUsageDocument>({
    _id: { type: String, required: true },
    count: { type: Number, required: true, default: 0 },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } }
})

export const AiUsage = model<AiUsageDocument>('AiUsage', aiUsageSchema)
