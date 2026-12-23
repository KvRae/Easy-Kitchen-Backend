import { Document, Schema, Types, model } from 'mongoose'

// A code sent to an email address to prove that someone reads it. Secrets are stored hashed.
export interface EmailCodeDocument extends Document {
    email: string
    // The account that confirms its address, or the account to create once the code is confirmed
    user?: Types.ObjectId
    signUp?: { username: string, passwordHash: string }
    tokenHash: string
    codeHash: string
    attempts: number
    expiresAt: Date
}

const emailCodeSchema = new Schema<EmailCodeDocument>({
    email: { type: String, required: true },
    user: { type: Schema.Types.ObjectId, ref: 'User' },
    signUp: {
        type: new Schema({
            username: { type: String, required: true },
            passwordHash: { type: String, required: true }
        }, { _id: false })
    },
    tokenHash: { type: String, required: true, unique: true },
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    // An unconfirmed sign-up disappears with its code, so it never keeps an email or a username
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } }
})

export const EmailCode = model<EmailCodeDocument>('EmailCode', emailCodeSchema)
