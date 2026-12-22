require('dotenv').config()
const mongoose = require('mongoose')

// Validate required environment variables
for (const name of ['DATABASE_URL', 'JWT_SECRET']) {
  if (!process.env[name]) {
    console.error(`Missing ${name} environment variable. Please set it in your .env file.`)
    process.exit(1)
  }
}
if (process.env.JWT_SECRET.length < 32) {
  console.warn('JWT_SECRET is shorter than 32 characters and may be guessable. Use a long random value.')
}

const app = require('./app')

mongoose.connect(process.env.DATABASE_URL, { useNewUrlParser: true, useUnifiedTopology: true })
const db = mongoose.connection
mongoose.set('useCreateIndex', true)
mongoose.set('useFindAndModify', false)
db.on('error', (error) => console.error(error))
db.once('open', () => {
  console.log('Connected to Database')
})

const PORT = process.env.PORT || 3000
app.listen(PORT, () => console.log(`Server Started on port ${PORT}`))
