const mongoose = require('mongoose')

// One document per signed-in device. Only the hash of the current refresh token is stored.
const sessionSchema = new mongoose.Schema({
    _id: { type: String, required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true },
    // user.tokenVersion when the session was created; a later bump invalidates the session
    tokenVersion: { type: Number, required: true },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } }
}, { timestamps: true })

module.exports = mongoose.model('Session', sessionSchema)
