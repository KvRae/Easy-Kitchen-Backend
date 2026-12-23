import { Document, Schema, Types, model } from 'mongoose'

export type Role = 'user' | 'admin'

export interface UserDocument extends Document<Types.ObjectId> {
    _id: Types.ObjectId
    username: string
    email: string
    // Whether a code sent to the address was confirmed. Accounts made before app 1.2 start without it.
    emailVerified: boolean
    // Google's permanent id ("sub") of the linked Google account
    googleId?: string
    // Only present when a query asks for it with select('+password')
    password?: string
    role: Role
    tokenVersion: number
    phone?: string
    image: string
    recettes: Types.ObjectId[]
    comments: Types.ObjectId[]
}

const userSchema = new Schema<UserDocument>({
    username: { type: String, required: true, unique: true },
    email: { type: String, required: true, unique: true },
    emailVerified: { type: Boolean, default: false },
    // Unlike the email address, it never changes and is never given to someone else
    googleId: { type: String, unique: true, sparse: true },
    password: {
        type: String,
        required: true,
        minlength: 6,
        // Never loaded unless a query asks for it with select('+password')
        select: false
    },
    // There is no endpoint that changes this; admins are set directly in the database
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
    // Increased to invalidate every token issued so far
    tokenVersion: { type: Number, default: 0 },
    phone: { type: String, required: false, sparse: true, minlength: 8 },
    image: { type: String, default: 'http://localhost:3000/api/users/image/avatar/avatar.jpg' },
    recettes: [{ type: Schema.Types.ObjectId, ref: 'Recette' }],
    comments: [{ type: Schema.Types.ObjectId, ref: 'Comment' }]
}, {
    timestamps: true,
    toJSON: {
        transform: (_doc: unknown, ret: Record<string, unknown>) => {
            delete ret.password
            delete ret.tokenVersion
            delete ret.googleId
            return ret
        }
    }
})

export const User = model<UserDocument>('User', userSchema)
