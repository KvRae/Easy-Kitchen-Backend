import cors from 'cors'
import express, { RequestHandler } from 'express'
import mongoose from 'mongoose'
import * as errorHandler from './middleware/error-handler'
import aiRouter from './routes/ai'
import areaRouter from './routes/areas'
import authRoute from './routes/auth'
import categoryRouter from './routes/categories'
import communityRouter from './routes/community'
import commentRouter from './routes/comments'
import foodRouter from './routes/foods'
import ingredientRouter from './routes/ingredients'
import recetteRouter from './routes/recettes'
import translationRouter from './routes/translations'
import userRouter from './routes/users'
import { specs, swaggerUi } from './swagger'

const app = express()

// Number of reverse proxies in front of the server, needed for req.ip and rate limits. Render sets RENDER.
app.set('trust proxy', Number(process.env.TRUST_PROXY || (process.env.RENDER ? 1 : 0)))
app.disable('x-powered-by')

app.use(express.urlencoded({ extended: true }))

app.use(cors())
app.use(express.json())

const healthCheck: RequestHandler = (_req, res) => {
  res.status(200).json({
    status: 'OK',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
  })
}

/**
 * @swagger
 * /:
 *   get:
 *     summary: Health check endpoint
 *     description: Returns the health status of the API and database connection
 *     tags: [Health]
 *     responses:
 *       200:
 *         description: API is healthy
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/HealthCheck'
 */
app.get('/', healthCheck)

/**
 * @swagger
 * /health:
 *   get:
 *     summary: Alternative health check endpoint
 *     description: Returns the health status of the API and database connection
 *     tags: [Health]
 *     responses:
 *       200:
 *         description: API is healthy
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/HealthCheck'
 */
app.get('/health', healthCheck)

// The app asks for this when it opens, only to wake the server up
app.get('/api', healthCheck)

// Swagger API documentation
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(specs, {
  explorer: true,
  customCss: '.swagger-ui .topbar { display: none }',
  customSiteTitle: 'Easy Kitchen API Documentation',
}));

// use routes
app.use('/api/', authRoute)

app.use('/api/users', userRouter)

app.use('/api/ingredients', ingredientRouter)

app.use('/api/recettes', recetteRouter)

app.use('/api/categories', categoryRouter)

app.use('/api/food', foodRouter)

app.use('/api/comments', commentRouter)

app.use('/api/areas', areaRouter)

app.use('/api/ai', aiRouter)

app.use('/api/translations', translationRouter)

app.use('/api/community', communityRouter)

app.use(errorHandler.notFound)
app.use(errorHandler.errorHandler)

export default app
