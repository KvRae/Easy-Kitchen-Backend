import { Router } from 'express';
import * as foodCtrl from '../controllers/FoodController';

const router = Router();

/**
 * @swagger
 * tags:
 *   name: Foods
 *   description: Food item management endpoints
 */

/**
 * @swagger
 * /api/food:
 *   get:
 *     summary: Get all food items, or one page of them
 *     description: >
 *       Without parameters the whole list is sent. Send its ETag back in If-None-Match to get a 304 when nothing changed.
 *       A page also has the number of recipes in the X-Total-Count header.
 *     tags: [Foods]
 *     parameters:
 *       - in: query
 *         name: page
 *         schema: { type: integer, minimum: 1, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 40 }
 *     responses:
 *       200:
 *         description: List of all food items
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   _id:
 *                     type: string
 *                   name:
 *                     type: string
 *                   vegan:
 *                     type: boolean
 *                   vegetarian:
 *                     type: boolean
 */
router.get('/', foodCtrl.getAll);

/**
 * @swagger
 * /api/food/vegan:
 *   get:
 *     summary: Get all vegan food items
 *     tags: [Foods]
 *     responses:
 *       200:
 *         description: List of vegan food items
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 */
router.get('/vegan', foodCtrl.getAllVegan);

/**
 * @swagger
 * /api/food/Vegetarian:
 *   get:
 *     summary: Get all vegetarian food items
 *     tags: [Foods]
 *     responses:
 *       200:
 *         description: List of vegetarian food items
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 */
router.get('/Vegetarian', foodCtrl.getAllVegetarian);

/**
 * @swagger
 * /api/food/{id}:
 *   get:
 *     summary: Get food item by ID
 *     tags: [Foods]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Food item ID
 *     responses:
 *       200:
 *         description: Food item details
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 _id:
 *                   type: string
 *                 name:
 *                   type: string
 *                 vegan:
 *                   type: boolean
 *                 vegetarian:
 *                   type: boolean
 *       404:
 *         description: Food item not found
 */
router.get('/:id', foodCtrl.getById);

export default router;
