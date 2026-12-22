const mongoose = require('mongoose')
const { User } = require('../models/user')
const { verifyAccessToken } = require('../services/tokens')

const unauthorized = (res) =>
    res.status(401).set('WWW-Authenticate', 'Bearer').json({ error: 'Authentication required' })

// Loads the signed-in user into req.user
exports.requireAuth = async (req, res, next) => {
    const match = /^Bearer (\S+)$/i.exec(req.get('Authorization') || '')
    if (!match) return unauthorized(res)

    let claims
    try {
        claims = verifyAccessToken(match[1])
    } catch (error) {
        return unauthorized(res)
    }

    try {
        const user = await User.findById(claims.sub)
        // The version check makes a password change or account deletion take effect at once
        if (!user || (user.tokenVersion || 0) !== claims.ver) return unauthorized(res)
        req.user = user
        return next()
    } catch (error) {
        return next(error)
    }
}

const forbidden = (res) => res.status(403).json({ error: 'You are not allowed to do this' })
const isAdmin = (user) => user.role === 'admin'

exports.requireAdmin = (req, res, next) => isAdmin(req.user) ? next() : forbidden(res)

// The URL parameter must be the signed-in user's own id
exports.requireSelf = (param) => (req, res, next) =>
    String(req.user._id) === req.params[param] ? next() : forbidden(res)

// The document named by the URL parameter must belong to the signed-in user (or the user is an admin)
exports.requireOwner = (Model, ownerField, param) => async (req, res, next) => {
    const id = req.params[param]
    if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).json({ error: 'Invalid ID format' })
    try {
        const doc = await Model.findById(id)
        if (!doc) return res.status(404).json({ error: 'Not found' })
        const owner = doc[ownerField]
        if (!isAdmin(req.user) && (!owner || String(owner) !== String(req.user._id))) return forbidden(res)
        return next()
    } catch (error) {
        return next(error)
    }
}
