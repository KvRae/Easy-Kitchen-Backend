const bodyParser = require('body-parser')
const express = require('express')
const app = express()
const mongoose = require('mongoose')
const errorHandler = require('./middleware/error-handler')
const cors = require('cors')
const { specs, swaggerUi } = require('./swagger')

// Number of reverse proxies in front of the server, needed for req.ip and rate limits. Render sets RENDER.
app.set('trust proxy', Number(process.env.TRUST_PROXY || (process.env.RENDER ? 1 : 0)))
app.disable('x-powered-by')

app.use(bodyParser.urlencoded({ extended: true }))

//add routes variables
const userRouter = require('./routes/users').default
const authRoute = require('./routes/auth').default
const ingredientRouter = require('./routes/ingredients').default
const recetteRouter = require('./routes/recettes').default
const categoryRouter = require('./routes/categories').default
const foodRouter = require('./routes/foods').default
const commentRouter = require('./routes/comments').default
const areaRouter = require('./routes/areas').default

app.use(cors())
app.use(express.json())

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
app.get('/', (req, res) => {
  const healthCheck = {
    status: 'OK',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
  };
  res.status(200).json(healthCheck);
});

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
app.get('/health', (req, res) => {
  const healthCheck = {
    status: 'OK',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
  };
  res.status(200).json(healthCheck);
});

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

app.use(errorHandler.notFound)
app.use(errorHandler.errorHandler)

module.exports = app
