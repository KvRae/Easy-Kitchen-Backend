import bcrypt from 'bcryptjs'
import { RequestHandler, Response } from 'express'
import { currentUser } from '../middleware/auth'
import { User } from '../models/user'
import { ACCOUNT_EXISTS, accountExists, accountProblem, isText, isVerified, sessionUser } from '../services/accounts'
import { confirmCode, sendCode } from '../services/emailCodes'
import * as tokens from '../services/tokens'

const exists = (res: Response) => res.status(409).json({ error: ACCOUNT_EXISTS, code: 'account_exists' })

function codeSent(res: Response, email: string, result: Awaited<ReturnType<typeof sendCode>>) {
    if (result === 'too_many') {
        return res.status(429).json({ error: 'Too many codes requested. Please try again later.', code: 'too_many' })
    }
    if (result === 'failed') {
        return res.status(502).json({ error: 'The email could not be sent. Please try again later.', code: 'email_failed' })
    }
    return res.status(200).json({ message: 'A code has been sent to your email', email, token: result.token })
}

function codeRefused(res: Response, reason: 'expired' | 'wrong_code') {
    return reason === 'wrong_code'
        ? res.status(403).json({ error: 'Wrong code', code: reason })
        : res.status(410).json({ error: 'This code has expired. Request a new one.', code: reason })
}

const readCode = ({ token, code }: Record<string, unknown>) =>
    isText(token) && (typeof code === 'string' || typeof code === 'number') ? { token, code: String(code).trim() } : null

const codeMissing = (res: Response) => res.status(400).json({ error: 'token and code are required', code: 'invalid' })

// Nothing is created yet, so asking again with the same details sends a new code
export const signUp: RequestHandler = async (req, res, next) => {
    const problem = accountProblem(req.body)
    if (problem) return res.status(400).json({ error: problem, code: 'invalid' })
    const username = String(req.body.username).trim()
    const email = String(req.body.email).trim()
    const password: string = req.body.password
    try {
        if (await accountExists(username, email)) return exists(res)
        return codeSent(res, email, await sendCode({
            email, username, ip: req.ip || '', passwordHash: () => bcrypt.hash(password, 10)
        }))
    } catch (error) {
        return next(error)
    }
}

// Creates the account and signs in
export const confirmSignUp: RequestHandler = async (req, res, next) => {
    const input = readCode(req.body)
    if (!input) return codeMissing(res)
    try {
        const confirmed = await confirmCode(input.token, input.code, null)
        if (typeof confirmed === 'string') return codeRefused(res, confirmed)
        const user = await new User({
            username: confirmed.signUp!.username,
            email: confirmed.email,
            password: confirmed.signUp!.passwordHash,
            emailVerified: true
        }).save()
        return res.status(201).json({
            message: 'Account created successfully',
            user: sessionUser(user),
            ...await tokens.createSession(user)
        })
    } catch (error) {
        // Someone else took the name or the address in the meantime
        if ((error as { code?: number }).code === 11000) return exists(res)
        return next(error)
    }
}

// For accounts created before emails were confirmed
export const sendEmailCode: RequestHandler = async (req, res, next) => {
    const user = currentUser(req)
    if (isVerified(user)) return res.status(409).json({ error: 'This email is already confirmed', code: 'already_verified' })
    try {
        return codeSent(res, user.email, await sendCode({
            email: user.email, username: user.username, ip: req.ip || '', user: user._id
        }))
    } catch (error) {
        return next(error)
    }
}

export const confirmEmail: RequestHandler = async (req, res, next) => {
    const input = readCode(req.body)
    if (!input) return codeMissing(res)
    try {
        const user = currentUser(req)
        const confirmed = await confirmCode(input.token, input.code, user._id)
        if (typeof confirmed === 'string') return codeRefused(res, confirmed)
        // The code only proves the address it was sent to
        const updated = await User.findOneAndUpdate(
            { _id: user._id, email: confirmed.email }, { $set: { emailVerified: true } }, { new: true }
        )
        if (!updated) return codeRefused(res, 'expired')
        return res.status(200).json({ message: 'Email confirmed', user: sessionUser(updated) })
    } catch (error) {
        return next(error)
    }
}
