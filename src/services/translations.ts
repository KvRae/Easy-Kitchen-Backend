import { createHash } from 'crypto'
import { readFileSync } from 'fs'
import path from 'path'
import { gzipSync } from 'zlib'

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

export interface TranslationFile {
    json: Buffer
    gzip: Buffer
    etag: string
}

const files = new Map<TranslationLanguage, TranslationFile>()

export const isTranslationLanguage = (value: string): value is TranslationLanguage =>
    (TRANSLATION_LANGUAGES as readonly string[]).includes(value)

export const translationPath = (language: TranslationLanguage) =>
    path.join(__dirname, '..', '..', 'translations', `${language}.json`)

// Read and compressed once, on first use
export const translationFile = (language: TranslationLanguage): TranslationFile => {
    let file = files.get(language)
    if (!file) {
        const json = Buffer.from(JSON.stringify(JSON.parse(readFileSync(translationPath(language), 'utf8'))))
        // Weak, because the compressed and plain answers have the same content but not the same bytes
        const etag = `W/"${createHash('sha256').update(json).digest('hex').slice(0, 16)}"`
        file = { json, gzip: gzipSync(json, { level: 9 }), etag }
        files.set(language, file)
    }
    return file
}
