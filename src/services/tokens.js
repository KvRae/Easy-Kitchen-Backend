const crypto = require('crypto')
const jwt = require('jsonwebtoken')
const { Session } = require('../models/session')
const { User } = require('../models/user')

const ACCESS_TTL_SECONDS = 15 * 60
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000
const JWT_OPTIONS = { issuer: 'easy-kitchen', audience: 'easy-kitchen-api' }

const randomToken = () => crypto.randomBytes(32).toString('base64url')
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex')

function safeEqual(a, b) {
    const left = Buffer.from(a)
    const right = Buffer.from(b)
    return left.length === right.length && crypto.timingSafeEqual(left, right)
}

function issueAccessToken(user) {
    return jwt.sign({ ver: user.tokenVersion || 0 }, process.env.JWT_SECRET, {
        ...JWT_OPTIONS,
        algorithm: 'HS256',
        subject: String(user._id),
        expiresIn: ACCESS_TTL_SECONDS
    })
}

// Throws when the token is invalid, expired or was not issued as an access token
function verifyAccessToken(token) {
    return jwt.verify(token, process.env.JWT_SECRET, { ...JWT_OPTIONS, algorithms: ['HS256'] })
}

// `token` keeps its original name because the Android app reads it from the login response
const tokenResponse = (user, refreshToken) => ({
    token: issueAccessToken(user),
    refreshToken,
    expiresIn: ACCESS_TTL_SECONDS
})

async function createSession(user) {
    const id = randomToken()
    const secret = randomToken()
    await Session.create({
        _id: id,
        user: user._id,
        tokenHash: sha256(secret),
        tokenVersion: user.tokenVersion || 0,
        expiresAt: new Date(Date.now() + REFRESH_TTL_MS)
    })
    return tokenResponse(user, `${id}.${secret}`)
}

function parseRefreshToken(value) {
    if (typeof value !== 'string') return null
    const parts = value.split('.')
    return parts.length === 2 && parts[0] && parts[1] ? { id: parts[0], secret: parts[1] } : null
}

// Exchanges a refresh token for a new pair, or returns null.
// Each refresh token works once. Replaying an old one means it leaked, so the session is ended.
async function rotateSession(refreshToken) {
    const parsed = parseRefreshToken(refreshToken)
    if (!parsed) return null

    const secret = randomToken()
    const session = await Session.findOneAndUpdate(
        { _id: parsed.id, tokenHash: sha256(parsed.secret), expiresAt: { $gt: new Date() } },
        { $set: { tokenHash: sha256(secret), expiresAt: new Date(Date.now() + REFRESH_TTL_MS) } },
        { new: true }
    )
    if (!session) {
        await Session.deleteOne({ _id: parsed.id })
        return null
    }

    const user = await User.findById(session.user)
    if (!user || (user.tokenVersion || 0) !== session.tokenVersion) {
        await Session.deleteOne({ _id: session._id })
        return null
    }
    return tokenResponse(user, `${session._id}.${secret}`)
}

async function endSession(refreshToken) {
    const parsed = parseRefreshToken(refreshToken)
    if (parsed) await Session.deleteOne({ _id: parsed.id, tokenHash: sha256(parsed.secret) })
}

// Stores a new password hash and signs the user out everywhere
async function replacePassword(userId, passwordHash) {
    const user = await User.findByIdAndUpdate(
        userId,
        { $set: { password: passwordHash }, $inc: { tokenVersion: 1 } },
        { new: true }
    )
    await Session.deleteMany({ user: userId })
    return user
}

module.exports = {
    randomToken, sha256, safeEqual, issueAccessToken, verifyAccessToken,
    createSession, rotateSession, endSession, replacePassword
}
