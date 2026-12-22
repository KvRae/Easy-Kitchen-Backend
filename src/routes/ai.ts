import express, { Router } from 'express'
import * as aiCtrl from '../controllers/AiController'
import { aiLimiter } from '../middleware/rate-limits'

const router = Router()

/**
 * @swagger
 * tags:
 *   name: AI
 *   description: AI chef and photo scans. Each device has a number of requests per day.
 */

router.use(aiLimiter())

/**
 * @swagger
 * /api/ai/limits:
 *   get:
 *     summary: How many AI requests this device has left today
 *     tags: [AI]
 *     parameters:
 *       - { in: header, name: X-Device-Id, required: true, schema: { type: string }, description: Random id made by the app when it is installed }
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
 *         description: "A limit is reached. code is device_limit, network_limit, app_limit or too_fast"
 *       502:
 *         description: The AI did not answer
 *       503:
 *         description: The AI is over its quota or not set up
 */
router.post('/chat', aiCtrl.chat)

/**
 * @swagger
 * /api/ai/scan:
 *   post:
 *     summary: List the foods in a photo of a fridge or a receipt
 *     tags: [AI]
 *     parameters:
 *       - { in: header, name: X-Device-Id, required: true, schema: { type: string } }
 *       - { in: query, name: source, required: true, schema: { type: string, enum: [fridge, receipt] } }
 *     requestBody:
 *       required: true
 *       content:
 *         image/jpeg:
 *           schema: { type: string, format: binary }
 *     responses:
 *       200:
 *         description: "{ items: [{ name, confidence }], remaining, limit }"
 *       400:
 *         description: Not a JPEG, or an unknown source
 *       413:
 *         description: The photo is larger than 2 MB
 *       429:
 *         description: "A limit is reached. See /api/ai/chat"
 */
router.post('/scan', express.raw({ type: 'image/jpeg', limit: '2mb' }), aiCtrl.scan)

export default router
