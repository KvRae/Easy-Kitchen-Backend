import { Document, IndexOptions, Schema, Types, model } from 'mongoose'

export const REPORT_REASONS = ['unsafe', 'offensive', 'wrong', 'picture', 'copied', 'removal', 'other'] as const
export type ReportReason = typeof REPORT_REASONS[number]

/** Something wrong with a recipe of the catalogue, told by a user. Each account and each device counts once for a recipe. */
export interface ReportDocument extends Document {
    recipe: Types.ObjectId
    user: Types.ObjectId
    /** Hidden: it can't be turned back into the device's id. */
    device: string
    reason: ReportReason
    details: string
}

const schema = new Schema<ReportDocument>({
    recipe: { type: Schema.Types.ObjectId, required: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    device: { type: String, required: true },
    reason: { type: String, enum: [...REPORT_REASONS], required: true },
    details: { type: String, default: '' }
}, { timestamps: true })

schema.index({ recipe: 1, user: 1 }, { unique: true } as IndexOptions)
schema.index({ recipe: 1, device: 1 }, { unique: true } as IndexOptions)

export const Report = model<ReportDocument>('Report', schema)
