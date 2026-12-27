import { Router } from 'express'
import * as communityCtrl from '../controllers/CommunityController'
import { requireAuth } from '../middleware/auth'
import { recipeUpload } from '../middleware/upload'
import { authLimiter } from '../middleware/rate-limits'

const router = Router()

/**
 * @swagger
 * tags:
 *   name: Community
 *   description: Recipes shared by users. Each one is checked and corrected by the AI, then added to /api/food with credit.author.
 */

router.use(authLimiter())

/**
 * @swagger
 * /api/community/recipes:
 *   post:
 *     summary: Share a recipe
 *     description: Needs a confirmed email. The recipe is reviewed in the background, which can take until the next day when the AI requests are used up.
 *     tags: [Community]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, ingredients, steps, consent]
 *             properties:
 *               name: { type: string, minLength: 3, maxLength: 80 }
 *               ingredients:
 *                 type: array
 *                 maxItems: 20
 *                 items: { type: object, properties: { name: { type: string, maxLength: 80 }, measure: { type: string, maxLength: 60 } } }
 *               steps: { type: array, maxItems: 30, items: { type: string, maxLength: 1000 } }
 *               servings: { type: integer, minimum: 1, maximum: 50 }
 *               minutes: { type: integer, minimum: 1, maximum: 2880 }
 *               consent: { type: boolean, enum: [true], description: The user agreed that everyone can see the recipe with their name }
 *               language: { type: string, enum: [en, fr, ar], description: Language of the answer when the recipe is refused }
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [recipe]
 *             properties:
 *               recipe: { type: string, description: The JSON above }
 *               photo: { type: string, format: binary, description: The author's own photo of the dish. A JPEG of at most 1 MB }
 *     responses:
 *       202:
 *         description: "{ recipe: { id, status, note, image, photoRefused, createdAt, name, ingredients, steps, servings, minutes } }. status is waiting, published, rejected or hidden"
 *       400:
 *         description: Something is missing or too long
 *       403:
 *         description: "The email isn't confirmed (code email_unverified)"
 *       429:
 *         description: "Too many recipes today (code share_limit)"
 *       503:
 *         description: "The photo can't be stored (code photo_unavailable). Sharing without a photo works"
 */
router.post('/recipes', requireAuth, recipeUpload, communityCtrl.share)

/**
 * @swagger
 * /api/community/recipes/mine:
 *   get:
 *     summary: The recipes shared by the signed-in user, newest first
 *     tags: [Community]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ author, recipes }. author is the name shown to other users"
 */
router.get('/recipes/mine', requireAuth, communityCtrl.mine)

/**
 * @swagger
 * /api/community/recipes/{id}:
 *   delete:
 *     summary: Remove one of your own recipes, also from the catalogue
 *     tags: [Community]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200:
 *         description: Removed
 *       404:
 *         description: Not found, or not yours
 */
router.delete('/recipes/:id', requireAuth, communityCtrl.removeMine)

/**
 * @swagger
 * /api/community/reports:
 *   post:
 *     summary: Report a recipe
 *     description: Emails the owner of the app. A community recipe is hidden once several users have reported it, each from a different account and device.
 *     tags: [Community]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: header, name: X-Device-Id, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [recipe, reason]
 *             properties:
 *               recipe: { type: string, description: Recipe id }
 *               reason: { type: string, enum: [unsafe, offensive, wrong, picture, copied, removal, other] }
 *               details: { type: string, maxLength: 500 }
 *     responses:
 *       201:
 *         description: Received
 *       404:
 *         description: No such recipe
 *       429:
 *         description: "Too many reports today (code report_limit)"
 */
router.post('/reports', requireAuth, communityCtrl.report)

// For the owner of the app, from the link in a report. The key in the address is the permission.
router.get('/moderate/:id', communityCtrl.moderatePage)
router.post('/moderate/:id', communityCtrl.moderate)

export default router
