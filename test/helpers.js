const fs = require('fs')
const os = require('os')
const path = require('path')

process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123'
process.env.GMAIL_USER = 'sender@example.com'
process.env.GMAIL_PASSWORD = 'unused'
process.env.CLIENT_ID = 'test-client-id'
process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'easy-kitchen-uploads-'))

// Capture emails instead of sending them
const mails = []
const mailer = { fail: false }
require('nodemailer').createTransport = () => ({
    sendMail: async (mail) => {
        if (mailer.fail) throw new Error('SMTP down')
        mails.push(mail)
        return { response: 'ok' }
    }
})

const mongoose = require('mongoose')
const request = require('supertest')
const { MongoMemoryServer } = require('mongodb-memory-server-core')
const app = require('../src/app')

let server

async function start() {
    server = await MongoMemoryServer.create({ binary: { version: '6.0.19' } })
    mongoose.set('useCreateIndex', true)
    mongoose.set('useFindAndModify', false)
    await mongoose.connect(server.getUri(), { useNewUrlParser: true, useUnifiedTopology: true })
    await Promise.all(Object.values(mongoose.models).map((model) => model.init()))
}

async function stop() {
    await mongoose.disconnect()
    await server.stop()
    fs.rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true })
}

let counter = 0
const PASSWORD = 'first-password'

// Registers and signs in a new user
async function signUp() {
    const username = `user${++counter}`
    const email = `${username}@example.com`
    await request(app).post('/api/register').send({ username, email, password: PASSWORD }).expect(201)
    const { body } = await request(app).post('/api/login').send({ email, password: PASSWORD }).expect(200)
    return { id: body.user.id, username, email, token: body.token, refreshToken: body.refreshToken }
}

const as = (user, test) => test.set('Authorization', `Bearer ${user.token}`)
const login = (email, password) => request(app).post('/api/login').send({ email, password })
const lastCode = () => /\b\d{6}\b(?=\s*<\/td>)/.exec(mails[mails.length - 1].html)[0]

module.exports = { app, request, start, stop, signUp, as, login, lastCode, mails, mailer, PASSWORD }
