import 'dotenv/config'
import mongoose from 'mongoose'
import app from './app'
import { jwtSecret, requiredEnv } from './config'
import { getCatalogue } from './services/catalogue'
import { reviewWaiting } from './services/community'

const REVIEW_EVERY = 10 * 60_000

function start() {
  const databaseUrl = requiredEnv('DATABASE_URL')
  if (jwtSecret().length < 32) {
    console.warn('JWT_SECRET is shorter than 32 characters and may be guessable. Use a long random value.')
  }

  mongoose.set('useCreateIndex', true)
  mongoose.set('useFindAndModify', false)
  mongoose.connection.on('error', (error) => console.error(error))
  mongoose.connection.once('open', () => {
    console.log('Connected to Database')
    // Have the recipes ready for the first request
    getCatalogue().catch((error) => console.error('Could not load the recipes:', error.message))
    // Recipes shared while the server was asleep, or left over from a day without AI requests
    void reviewWaiting()
    setInterval(reviewWaiting, REVIEW_EVERY).unref()
  })
  // Mongoose does not retry the first connection, so exit and let the host restart the server.
  // The error itself is logged by the handler above.
  mongoose.connect(databaseUrl, { useNewUrlParser: true, useUnifiedTopology: true })
    .catch(() => process.exit(1))

  const port = process.env.PORT || 3000
  app.listen(port, () => console.log(`Server Started on port ${port}`))
}

try {
  start()
} catch (error) {
  console.error(error instanceof Error ? error.message : error, '- set it in your .env file.')
  process.exit(1)
}
