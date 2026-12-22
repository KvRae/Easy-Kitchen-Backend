import { Request } from 'express'
import { Options, rateLimit } from 'express-rate-limit'

const WINDOW_MS = 15 * 60 * 1000
const text = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase() : '')

const limiter = (options: Partial<Options>) => rateLimit({
    windowMs: WINDOW_MS,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many attempts. Please try again later.' },
    ...options
})

// Counters live in memory: they reset on restart and are per instance.
// Limits on reset codes are enforced in the database instead (services/passwordReset.js).
export const authLimiter = () => limiter({ limit: 300 })

const account = (req: Request) => text(req.body.email) || text(req.body.username)

export const loginLimiter = () => limiter({
    limit: 10,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => `${req.ip}|${account(req)}`
})

export const resetLimiter = () => limiter({
    limit: 10,
    skipSuccessfulRequests: true,
    // Requests carrying a reset token must not use up the allowance for the email address
    keyGenerator: (req) => (req.body.resetToken ? `token|${req.ip}` : `email|${text(req.body.email)}`)
})

// Stops bursts. The daily AI limits are counted in the database (services/aiUsage.ts).
export const aiLimiter = () => limiter({
    windowMs: 60 * 1000,
    limit: 20,
    message: { error: 'Too many requests. Please wait a minute.', code: 'too_fast' }
})
