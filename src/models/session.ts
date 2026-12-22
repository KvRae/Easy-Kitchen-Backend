import { Document, Schema, Types, model } from 'mongoose'

// One document per signed-in device. Only the hash of the current refresh token is stored.
export interface SessionDocument extends Document<string> {
    _id: string
    user: Types.ObjectId
    tokenHash: string
    tokenVersion: number
    expiresAt: Date
}

const sessionSchema = new Schema<SessionDocument>({
    _id: { type: String, required: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true },
    // user.tokenVersion when the session was created; a later bump invalidates the session
    tokenVersion: { type: Number, required: true },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } }
}, { timestamps: true })

export const Session = model<SessionDocument>('Session', sessionSchema)
