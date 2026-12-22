const mongoose = require('mongoose')

// Server-side state of one password reset request. Secrets are stored hashed.
const passwordResetSchema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    requestTokenHash: { type: String, required: true, unique: true },
    codeHash: { type: String, required: true },
    codeExpiresAt: { type: Date, required: true },
    attempts: { type: Number, default: 0 },
    verifiedAt: { type: Date, default: null },
    resetTokenHash: { type: String, default: null, index: true },
    resetExpiresAt: { type: Date, default: null },
    closed: { type: Boolean, default: false },
    // Kept for an hour so requests per user can be counted
    createdAt: { type: Date, default: Date.now, index: { expireAfterSeconds: 3600 } }
})

module.exports = mongoose.model('PasswordReset', passwordResetSchema)
