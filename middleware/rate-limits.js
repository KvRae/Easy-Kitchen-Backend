const { rateLimit } = require('express-rate-limit')

const WINDOW_MS = 15 * 60 * 1000
const text = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '')

const limiter = (options) => rateLimit({
    windowMs: WINDOW_MS,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many attempts. Please try again later.' },
    ...options
})

// Counters live in memory: they reset on restart and are per instance.
// Limits on reset codes are enforced in the database instead (services/passwordReset.js).
exports.authLimiter = () => limiter({ limit: 300 })

const account = (req) => text(req.body.email) || text(req.body.username)

exports.loginLimiter = () => limiter({
    limit: 10,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => `${req.ip}|${account(req)}`
})

exports.resetLimiter = () => limiter({
    limit: 10,
    skipSuccessfulRequests: true,
    // Requests carrying a reset token must not use up the allowance for the email address
    keyGenerator: (req) => (req.body.resetToken ? `token|${req.ip}` : `email|${text(req.body.email)}`)
})
