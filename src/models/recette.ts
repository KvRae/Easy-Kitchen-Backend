import { Document, Schema, Types, model } from 'mongoose'
import { IngredientFields, ingredientFieldsSchema } from './ingredientFields'

export const DIFFICULTIES = ['Facile', 'Moyenne', 'Difficile'] as const
export type Difficulty = typeof DIFFICULTIES[number]

// A recipe created by a user
export interface RecetteDocument extends Document, IngredientFields {
    name?: string
    description?: string
    image: string
    isBio?: boolean
    duration?: number
    person?: number
    userId?: string
    difficulty?: Difficulty
    likes: number
    dislikes: number
    usersLiked: Types.ObjectId[]
    usersDisliked: Types.ObjectId[]
    comments: Types.ObjectId[]
    username: string
}

const recetteSchema = new Schema<RecetteDocument>({
    name: { type: String },
    description: { type: String },
    image: {
        type: String,
        default: 'http://localhost:3000/api/recettes/image/recipe/recipe.png',
        unique: false,
        required: false
    },
    isBio: { type: Boolean },
    duration: { type: Number },
    person: { type: Number },
    userId: { type: String },
    difficulty: { type: String, enum: [...DIFFICULTIES] },
    likes: { type: Number, default: 0 },
    dislikes: { type: Number, default: 0 },
    usersLiked: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    usersDisliked: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    comments: [{ type: Schema.Types.ObjectId, ref: 'Comment' }],
    username: { type: String, required: true },
    ...ingredientFieldsSchema()
}, { timestamps: true })

export const Recette = model<RecetteDocument>('Recette', recetteSchema)
