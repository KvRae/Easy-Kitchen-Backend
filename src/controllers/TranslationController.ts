import { RequestHandler } from 'express'
import { sendPrepared } from '../services/prepared'
import { isTranslationLanguage, translationFile } from '../services/translations'

export const getTranslations: RequestHandler = (req, res) => {
    const { language } = req.params
    if (!isTranslationLanguage(language)) {
        return res.status(404).json({ error: 'No translations for this language' })
    }
    return sendPrepared(req, res, translationFile(language))
}
