import { Document, Schema, Types, model } from 'mongoose'

// Server-side state of one password reset request. Secrets are stored hashed.
export interface PasswordResetDocument extends Document {
    user: Types.ObjectId
    requestTokenHash: string
    codeHash: string
    codeExpiresAt: Date
    attempts: number
    verifiedAt: Date | null
    resetTokenHash: string | null
    resetExpiresAt: Date | null
    closed: boolean
    createdAt: Date
}

const passwordResetSchema = new Schema<PasswordResetDocument>({
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    requestTokenHash: { type: String, required: true, unique: true },
    codeHash: { type: String, required: true },
    codeExpiresAt: { type: Date, required: true },
    attempts: { type: Number, default: 0 },
    verifiedAt: { type: Date, default: null },
    resetTokenHash: { type: String, default: null, index: true },
    resetExpiresAt: { type: Date, default: null },
    closed: { type: Boolean, default: false },
    // Kept for an hour so requests per user can be counted
    createdAt: { type: Date, default: Date.now, index: { expireAfterSeconds: 3600 } }
})

export const PasswordReset = model<PasswordResetDocument>('PasswordReset', passwordResetSchema)
