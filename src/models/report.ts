import { Document, IndexOptions, Schema, Types, model } from 'mongoose'

export const REPORT_REASONS = ['unsafe', 'offensive', 'wrong', 'picture', 'copied', 'other'] as const
export type ReportReason = typeof REPORT_REASONS[number]

/** Something wrong with a recipe of the catalogue, told by a user. One for each user and recipe. */
export interface ReportDocument extends Document {
    recipe: Types.ObjectId
    user: Types.ObjectId
    reason: ReportReason
    details: string
}

const schema = new Schema<ReportDocument>({
    recipe: { type: Schema.Types.ObjectId, required: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, enum: [...REPORT_REASONS], required: true },
    details: { type: String, default: '' }
}, { timestamps: true })

schema.index({ recipe: 1, user: 1 }, { unique: true } as IndexOptions)

export const Report = model<ReportDocument>('Report', schema)
