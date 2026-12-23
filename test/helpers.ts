import { UPLOAD_DIR } from './env'
import fs from 'fs'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import mongoose from 'mongoose'
import request, { Test } from 'supertest'
import app from '../src/app'

export interface TestUser {
    id: string
    username: string
    email: string
    token: string
    refreshToken: string
}

// Capture the emails given to Brevo instead of sending them
const mails: { html: string, text: string, to: string, from: string }[] = []
const mailer = { fail: false }
const realFetch = global.fetch
global.fetch = (async (url: string, init: { headers: Record<string, string>, body: string }) => {
    if (url !== 'https://api.brevo.com/v3/smtp/email') return realFetch(url, init)
    if (mailer.fail || init.headers['api-key'] !== 'test-brevo-key') {
        return new Response('{"code":"unauthorized"}', { status: 401 })
    }
    const { htmlContent, textContent, to, sender } = JSON.parse(init.body)
    mails.push({ html: htmlContent, text: textContent, to: to[0].email, from: sender.email })
    return new Response('{"messageId":"1"}', { status: 201 })
}) as unknown as typeof fetch

let server: MongoMemoryServer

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
    fs.rmSync(UPLOAD_DIR, { recursive: true, force: true })
}

let counter = 0
const PASSWORD = 'first-password'

// Registers and signs in a new user
async function signUp(): Promise<TestUser> {
    const username = `user${++counter}`
    const email = `${username}@example.com`
    await request(app).post('/api/register').send({ username, email, password: PASSWORD }).expect(201)
    const { body } = await request(app).post('/api/login').send({ email, password: PASSWORD }).expect(200)
    return { id: body.user.id, username, email, token: body.token, refreshToken: body.refreshToken }
}

const as = (user: TestUser, test: Test) => test.set('Authorization', `Bearer ${user.token}`)
const login = (email: unknown, password: unknown) => request(app).post('/api/login').send({ email, password })
const lastCode = () => /\b\d{6}\b(?=\s*<\/td>)/.exec(mails[mails.length - 1].html)![0]

export { app, request, start, stop, signUp, as, login, lastCode, mails, mailer, PASSWORD }
