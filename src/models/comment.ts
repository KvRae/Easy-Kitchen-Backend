import { Document, Schema, Types, model } from 'mongoose'

export interface CommentDocument extends Document {
    text: string
    date: Date
    recette?: Types.ObjectId
    user?: Types.ObjectId
    username: string
}

const commentSchema = new Schema<CommentDocument>({
    text: { type: String, required: true },
    date: { type: Date, default: Date.now },
    recette: { type: Schema.Types.ObjectId, ref: 'Recette' },
    user: { type: Schema.Types.ObjectId, ref: 'User' },
    username: { type: String, required: true }
}, { timestamps: true })

export const Comment = model<CommentDocument>('Comment', commentSchema)
