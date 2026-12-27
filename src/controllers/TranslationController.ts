import { RequestHandler } from 'express'
import { sendPrepared } from '../services/prepared'
import { isTranslationLanguage, translationFile } from '../services/translations'

export const getTranslations: RequestHandler = async (req, res, next) => {
    const { language } = req.params
    if (!isTranslationLanguage(language)) {
        return res.status(404).json({ error: 'No translations for this language' })
    }
    try {
        return sendPrepared(req, res, await translationFile(language))
    } catch (error) {
        return next(error)
    }
}
