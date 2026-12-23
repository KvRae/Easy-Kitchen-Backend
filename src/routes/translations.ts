import express from 'express'
import * as translationController from '../controllers/TranslationController'

const router = express.Router()

/**
 * @swagger
 * /api/translations/{language}:
 *   get:
 *     summary: Recipe texts in another language
 *     description: >
 *       Names, ingredients, measures, cuisines, categories and steps. English texts are the keys: ingredients and
 *       measures in lower case, and measures with # in place of every number. Texts without a translation are left out.
 *       Send the ETag back in If-None-Match to get a 304 when nothing changed.
 *     tags: [Food]
 *     parameters:
 *       - in: path
 *         name: language
 *         required: true
 *         schema:
 *           type: string
 *           enum: [fr, ar]
 *     responses:
 *       200:
 *         description: The translations
 *       304:
 *         description: Not changed since the version in If-None-Match
 *       404:
 *         description: No translations for this language
 */
router.get('/:language', translationController.getTranslations)

export default router
