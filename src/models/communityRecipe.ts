import { Document, Schema, Types, model } from 'mongoose'
import { RecipeInfo } from './food'

export interface IngredientLine { name: string, measure: string }

/** What the user wrote, in any language. */
export interface RecipeDraft {
    name: string
    ingredients: IngredientLine[]
    steps: string[]
    servings?: number
    minutes?: number
}

export interface RecipeTranslation {
    name: string
    ingredients: string[]
    steps: string[]
    /** One for each ingredient. Recipes reviewed before these were asked for have neither. */
    measures?: string[]
    area?: string
}

/** The recipe as corrected by the AI, in English like the rest of the catalogue. */
export interface ReviewedRecipe {
    name: string
    category: string
    area: string
    ingredients: IngredientLine[]
    steps: string[]
    info: RecipeInfo
    photoSearch: string
    translations: Record<'fr' | 'ar', RecipeTranslation>
}

export interface RecipePicture {
    url: string
    /** These three are missing for the author's own photo, which needs no other credit than the recipe. */
    page?: string
    author?: string
    license?: string
    licenseUrl?: string
}

// waiting: not reviewed yet. rejected: by the AI. hidden: after reports, or by the owner of the app.
export const COMMUNITY_STATUSES = ['waiting', 'published', 'rejected', 'hidden'] as const
export type CommunityStatus = typeof COMMUNITY_STATUSES[number]

/** A recipe shared by a user. Once published, a copy with the same id is in the catalogue (models/food.ts). */
export interface CommunityRecipeDocument extends Document<Types.ObjectId> {
    _id: Types.ObjectId
    author: Types.ObjectId
    language: string
    draft: RecipeDraft
    status: CommunityStatus
    /** Why it was refused, in the author's language. */
    note?: string
    reviewed?: ReviewedRecipe
    /** The author's own, by its key in the storage (services/storage.ts). */
    photo?: string
    /** The author's photo didn't show the dish well enough. */
    photoRefused?: boolean
    picture?: RecipePicture
    /**
     * Not searched any more. A recipe is published before that, with the app's own drawing. Recipes from before this field
     * (it was pictureDone) that have no picture are searched once more.
     */
    pictureSearched?: boolean
    pictureTries: number
    /** Unusable answers from the AI. */
    reviewTries: number
    /** A review in progress moves this forward, so that no other one starts. */
    nextTryAt: Date
    createdAt: Date
}

const schema = new Schema<CommunityRecipeDocument>({
    author: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    language: { type: String, default: 'en' },
    draft: { type: Schema.Types.Mixed, required: true },
    status: { type: String, enum: [...COMMUNITY_STATUSES], default: 'waiting' },
    note: String,
    reviewed: Schema.Types.Mixed,
    photo: String,
    photoRefused: Boolean,
    picture: Schema.Types.Mixed,
    pictureSearched: Boolean,
    pictureTries: { type: Number, default: 0 },
    reviewTries: { type: Number, default: 0 },
    nextTryAt: { type: Date, default: () => new Date() }
}, { timestamps: true })

schema.index({ status: 1, nextTryAt: 1 })

export const CommunityRecipe = model<CommunityRecipeDocument>('CommunityRecipe', schema)
