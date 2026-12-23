import { readFileSync } from 'fs'
import path from 'path'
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

const files = new Map<TranslationLanguage, PreparedJson>()

export const isTranslationLanguage = (value: string): value is TranslationLanguage =>
    (TRANSLATION_LANGUAGES as readonly string[]).includes(value)

export const translationPath = (language: TranslationLanguage) =>
    path.join(__dirname, '..', '..', 'translations', `${language}.json`)

// Read and compressed once, on first use
export const translationFile = (language: TranslationLanguage): PreparedJson => {
    let file = files.get(language)
    if (!file) {
        file = prepareJson(JSON.stringify(JSON.parse(readFileSync(translationPath(language), 'utf8'))))
        files.set(language, file)
    }
    return file
}
