const crypto = require('crypto')
const { PasswordReset } = require('../models/passwordReset')
const { randomToken, sha256, safeEqual } = require('./tokens')

const CODE_TTL_MS = 15 * 60 * 1000
const RESET_TTL_MS = 5 * 60 * 1000
const MAX_ATTEMPTS = 5
const MAX_REQUESTS_PER_HOUR = 5

// Keyed, because a plain hash of a six-digit code could be reversed from a database dump
const hashCode = (requestToken, code) =>
    crypto.createHmac('sha256', process.env.JWT_SECRET).update(`reset:${requestToken}:${code}`).digest('hex')

// Returns null when this user has asked for too many codes
async function createReset(user) {
    const recent = await PasswordReset.countDocuments({
        user: user._id,
        createdAt: { $gt: new Date(Date.now() - 60 * 60 * 1000) }
    })
    if (recent >= MAX_REQUESTS_PER_HOUR) return null

    const code = String(crypto.randomInt(100000, 1000000))
    const requestToken = randomToken()
    const reset = await PasswordReset.create({
        user: user._id,
        requestTokenHash: sha256(requestToken),
        codeHash: hashCode(requestToken, code),
        codeExpiresAt: new Date(Date.now() + CODE_TTL_MS)
    })
    // Only the latest code stays valid
    await PasswordReset.updateMany({ user: user._id, _id: { $ne: reset._id } }, { $set: { closed: true } })
    return { id: reset._id, code, requestToken }
}

const cancelReset = (id) => PasswordReset.updateOne({ _id: id }, { $set: { closed: true } })

// Returns { status: 'invalid' | 'wrong_code' | 'verified', resetToken? }
async function verifyCode(requestToken, code) {
    // The attempt is counted before comparing, so parallel guesses cannot exceed the limit
    const reset = await PasswordReset.findOneAndUpdate(
        {
            requestTokenHash: sha256(requestToken),
            closed: false,
            verifiedAt: null,
            attempts: { $lt: MAX_ATTEMPTS },
            codeExpiresAt: { $gt: new Date() }
        },
        { $inc: { attempts: 1 } },
        { new: true }
    )
    if (!reset) return { status: 'invalid' }
    if (!safeEqual(reset.codeHash, hashCode(requestToken, code))) return { status: 'wrong_code' }

    const resetToken = randomToken()
    const verified = await PasswordReset.findOneAndUpdate(
        { _id: reset._id, closed: false, verifiedAt: null },
        {
            $set: {
                verifiedAt: new Date(),
                resetTokenHash: sha256(resetToken),
                resetExpiresAt: new Date(Date.now() + RESET_TTL_MS)
            }
        },
        { new: true }
    )
    return verified ? { status: 'verified', resetToken } : { status: 'invalid' }
}

const consume = async (filter) => {
    const reset = await PasswordReset.findOneAndUpdate(
        { ...filter, closed: false, verifiedAt: { $ne: null }, resetExpiresAt: { $gt: new Date() } },
        { $set: { closed: true } }
    )
    return reset ? reset.user : null
}

// Both return the user id once per verified reset, otherwise null
const consumeByToken = (resetToken) => consume({ resetTokenHash: sha256(resetToken) })
const consumeByUser = (userId) => consume({ user: userId })

module.exports = { createReset, cancelReset, verifyCode, consumeByToken, consumeByUser }
