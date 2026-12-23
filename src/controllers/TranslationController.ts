import { RequestHandler } from 'express'
import { isTranslationLanguage, translationFile } from '../services/translations'

export const getTranslations: RequestHandler = (req, res) => {
    const { language } = req.params
    if (!isTranslationLanguage(language)) {
        return res.status(404).json({ error: 'No translations for this language' })
    }
    const file = translationFile(language)
    // Kept by the app and checked again with If-None-Match, so an unchanged file is never sent twice
    res.set({ ETag: file.etag, 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' })
    if (req.fresh) return res.status(304).end()

    res.type('application/json')
    if (req.acceptsEncodings('gzip')) {
        res.set('Content-Encoding', 'gzip')
        return res.status(200).send(file.gzip)
    }
    return res.status(200).send(file.json)
}
