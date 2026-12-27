import express, { Router } from 'express'
import * as aiCtrl from '../controllers/AiController'
import { aiAccess } from '../middleware/ai-access'
import { aiLimiter } from '../middleware/rate-limits'

const router = Router()

/**
 * @swagger
 * tags:
 *   name: AI
 *   description: AI chef and photo scans, for accounts with a confirmed email (403 email_unverified otherwise). Each device and each account has a number of requests per day.
 */

router.use(aiLimiter(), aiAccess)

/**
 * @swagger
 * /api/ai/limits:
 *   get:
 *     summary: How many AI requests this device has left today
 *     tags: [AI]
 *     parameters:
 *       - { in: header, name: X-Device-Id, required: true, schema: { type: string }, description: Hash of the phone's id, or a random id in versions before 1.2 }
 *     responses:
 *       200:
 *         description: Remaining requests and daily limit for chat and scan
 *       400:
 *         description: Missing or invalid device id
 */
router.get('/limits', aiCtrl.limits)

/**
 * @swagger
 * /api/ai/chat:
 *   post:
 *     summary: Ask the AI chef
 *     tags: [AI]
 *     parameters:
 *       - { in: header, name: X-Device-Id, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [message]
 *             properties:
 *               message: { type: string, maxLength: 12000 }
 *     responses:
 *       200:
 *         description: "{ reply, remaining, limit }"
 *       400:
 *         description: Invalid message or device id
 *       422:
 *         description: The AI refused the request
 *       429:
 *         description: "A limit is reached. code is device_limit, account_limit, network_limit, app_limit or too_fast"
 *       502:
 *         description: The AI did not answer
 *       503:
 *         description: The AI is over its quota or not set up
 */
router.post('/chat', aiCtrl.chat)

/**
 * @swagger
 * /api/ai/recipe:
 *   post:
 *     summary: Complete a recipe that the user is writing to share
 *     description: Keeps what the user wrote and adds the missing ingredients, amounts and steps. Nothing is saved. Counts as a question to the chef.
 *     tags: [AI]
 *     parameters:
 *       - { in: header, name: X-Device-Id, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name]
 *             properties:
 *               name: { type: string, minLength: 3 }
 *               ingredients: { type: array, items: { type: object, properties: { name: { type: string }, measure: { type: string } } } }
 *               steps: { type: array, items: { type: string } }
 *               servings: { type: integer }
 *               minutes: { type: integer }
 *               language: { type: string, enum: [en, fr, ar] }
 *     responses:
 *       200:
 *         description: "{ recipe: { name, ingredients: [{ name, measure }], steps, servings, minutes }, remaining, limit }"
 *       400:
 *         description: The name is missing
 *       422:
 *         description: "The name isn't a dish (code blocked)"
 *       429:
 *         description: "A limit is reached. See /api/ai/chat"
 */
router.post('/recipe', aiCtrl.recipe)

/**
 * @swagger
 * /api/ai/scan:
 *   post:
 *     summary: List the foods in a photo of a fridge or a receipt, or estimate the nutrition of a meal
 *     tags: [AI]
 *     parameters:
 *       - { in: header, name: X-Device-Id, required: true, schema: { type: string } }
 *       - { in: query, name: source, required: true, schema: { type: string, enum: [fridge, receipt, meal] } }
 *       - { in: query, name: lang, description: Language of the names in a meal scan, schema: { type: string, enum: [en, fr, ar] } }
 *       - { in: query, name: dish, description: What the user says the meal is. Trusted over the photo, schema: { type: string, maxLength: 100 } }
 *     requestBody:
 *       required: true
 *       content:
 *         image/jpeg:
 *           schema: { type: string, format: binary }
 *     responses:
 *       200:
 *         description: "{ items: [{ name, confidence }], remaining, limit }. A meal also has dish, and each item grams, calories, protein, carbs, fat, fibre and sugar for that weight"
 *       400:
 *         description: Not a JPEG, or an unknown source
 *       413:
 *         description: The photo is larger than 2 MB
 *       429:
 *         description: "A limit is reached. See /api/ai/chat"
 */
router.post('/scan', express.raw({ type: 'image/jpeg', limit: '2mb' }), aiCtrl.scan)

export default router
