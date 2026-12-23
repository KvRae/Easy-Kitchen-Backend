import { Document, Schema, model } from 'mongoose'

// How often something was done in one period, such as the AI requests of one device today.
// Kept in the database because the server restarts whenever it has been idle.
export interface UsageCounterDocument extends Document<string> {
    _id: string
    count: number
    expiresAt: Date
}

const usageCounterSchema = new Schema<UsageCounterDocument>({
    _id: { type: String, required: true },
    count: { type: Number, required: true, default: 0 },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } }
})

export const UsageCounter = model<UsageCounterDocument>('UsageCounter', usageCounterSchema, 'aiusages')
