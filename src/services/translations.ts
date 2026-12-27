import { readFileSync } from 'fs'
import mongoose from 'mongoose'
import path from 'path'
import { CommunityRecipe } from '../models/communityRecipe'
import { Food } from '../models/food'
import { PreparedJson, prepareJson } from './prepared'

// Recipe texts in other languages, kept in files so that the English catalogue in the database stays as it is.
// The app shows them over the English text, which it still uses for allergies, pantry matching and timers.
export const TRANSLATION_LANGUAGES = ['fr', 'ar'] as const
export type TranslationLanguage = typeof TRANSLATION_LANGUAGES[number]

export interface Translations {
    // English name in lower case -> name
    meals: Record<string, string>
    // Recipe id -> steps, one for each step the app splits the English instructions into
    steps: Record<string, string[]>
    // English name in lower case -> name
    ingredients: Record<string, string>
    // English measure in lower case, with # in place of every number -> measure
    measures: Record<string, string>
    areas: Record<string, string>
    categories: Record<string, string>
}

const REFRESH_AFTER = 5 * 60_000
const files = new Map<TranslationLanguage, { file: PreparedJson, loadedAt: number }>()

export const isTranslationLanguage = (value: string): value is TranslationLanguage =>
    (TRANSLATION_LANGUAGES as readonly string[]).includes(value)

export const translationPath = (language: TranslationLanguage) =>
    path.join(__dirname, '..', '..', 'translations', `${language}.json`)

const key = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()

// What the app takes for one number, also "1 1/2", "1½" and "½" (RecipeTexts.kt)
const NUM = '(?:\\d+(?:[.,]\\d+)?(?:\\s*[/⁄]\\s*\\d+)?|[¼½¾⅓⅔⅛⅜⅝⅞⅙⅚⅕])'
const NUMBER = new RegExp(`${NUM}(?:\\s*${NUM})*`, 'g')
const numbers = (text: string) => (text.match(NUMBER) ?? []).join('|')

/** Adds the texts of published community recipes. The file wins, because its texts were checked by people. */
async function addCommunity(texts: Translations, language: TranslationLanguage) {
    // Mongoose would wait for the connection, and the file is enough until then
    if (mongoose.connection.readyState !== 1) throw new Error('no database connection')
    const shared = await CommunityRecipe.find({ status: 'published' }).select('reviewed')
    // A recipe gets another name in the catalogue when its own was taken
    const names = new Map((await Food.find({ _id: { $in: shared.map(({ _id }) => _id) } }).select('strMeal'))
        .map((food) => [String(food._id), food.strMeal]))
    for (const { _id, reviewed } of shared) {
        const translated = reviewed?.translations?.[language]
        if (!reviewed || !translated) continue
        const name = names.get(String(_id)) ?? reviewed.name
        const addition = name.startsWith(reviewed.name) ? name.slice(reviewed.name.length).replace(/^ by /, ' – ') : ''
        texts.meals[key(name)] ??= translated.name + addition
        if (translated.area) texts.areas[key(reviewed.area)] ??= translated.area
        texts.steps[String(_id)] = translated.steps
        reviewed.ingredients.forEach((item, index) => {
            texts.ingredients[key(item.name)] ??= translated.ingredients[index]
            const measure = translated.measures?.[index]
            // Shared by every recipe with this measure, so the numbers must be in the same places
            if (!measure || numbers(measure) !== numbers(item.measure)) return
            texts.measures[key(item.measure.replace(NUMBER, '#'))] ??= measure.replace(NUMBER, '#')
        })
    }
}

export const forgetTranslations = () => files.clear()

/** Made once and kept, because it is large. */
export async function translationFile(language: TranslationLanguage): Promise<PreparedJson> {
    const kept = files.get(language)
    if (kept && Date.now() - kept.loadedAt < REFRESH_AFTER) return kept.file
    const texts = JSON.parse(readFileSync(translationPath(language), 'utf8')) as Translations
    try {
        await addCommunity(texts, language)
    } catch (error) {
        console.error('Could not load the community translations:', error instanceof Error ? error.message : error)
        // Not kept, so that the next request tries again
        return kept?.file ?? prepareJson(JSON.stringify(texts))
    }
    const file = prepareJson(JSON.stringify(texts))
    files.set(language, { file, loadedAt: Date.now() })
    return file
}
