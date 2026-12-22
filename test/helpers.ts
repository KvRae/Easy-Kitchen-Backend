import { UPLOAD_DIR } from './env'
import fs from 'fs'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import mongoose from 'mongoose'
import nodemailer from 'nodemailer'
import request, { Test } from 'supertest'
import app from '../src/app'

export interface TestUser {
    id: string
    username: string
    email: string
    token: string
    refreshToken: string
}

// Capture emails instead of sending them
const mails: { html: string }[] = []
const mailer = { fail: false }
nodemailer.createTransport = (() => ({
    sendMail: async (mail: { html: string }) => {
        if (mailer.fail) throw new Error('SMTP down')
        mails.push(mail)
        return { response: 'ok' }
    }
})) as unknown as typeof nodemailer.createTransport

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
