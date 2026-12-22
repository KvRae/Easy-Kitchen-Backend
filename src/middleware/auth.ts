import { Request, RequestHandler, Response } from 'express'
import { Document, Model, isValidObjectId } from 'mongoose'
import { User, UserDocument } from '../models/user'
import { verifyAccessToken } from '../services/tokens'

declare global {
    namespace Express {
        interface Request {
            // Set by requireAuth
            user?: UserDocument
        }
    }
}

// The signed-in user, for handlers that run after requireAuth
export function currentUser(req: Request): UserDocument {
    if (!req.user) throw new Error('requireAuth is missing on this route')
    return req.user
}

const unauthorized = (res: Response) =>
    res.status(401).set('WWW-Authenticate', 'Bearer').json({ error: 'Authentication required' })

// Loads the signed-in user into req.user
export const requireAuth: RequestHandler = async (req, res, next) => {
    const match = /^Bearer (\S+)$/i.exec(req.get('Authorization') || '')
    if (!match) return unauthorized(res)

    let claims: ReturnType<typeof verifyAccessToken>
    try {
        claims = verifyAccessToken(match[1])
    } catch (error) {
        return unauthorized(res)
    }

    try {
        const user = await User.findById(claims.userId)
        // The version check makes a password change or account deletion take effect at once
        if (!user || (user.tokenVersion || 0) !== claims.version) return unauthorized(res)
        req.user = user
        return next()
    } catch (error) {
        return next(error)
    }
}

const forbidden = (res: Response) => res.status(403).json({ error: 'You are not allowed to do this' })
const isAdmin = (user: UserDocument) => user.role === 'admin'

export const requireAdmin: RequestHandler = (req, res, next) =>
    isAdmin(currentUser(req)) ? next() : forbidden(res)

// The URL parameter must be the signed-in user's own id
export const requireSelf = (param: string): RequestHandler => (req, res, next) =>
    String(currentUser(req)._id) === req.params[param] ? next() : forbidden(res)

// The document named by the URL parameter must belong to the signed-in user (or the user is an admin)
export const requireOwner = <T extends Document>(
    model: Model<T>,
    ownerField: keyof T,
    param: string
): RequestHandler => async (req, res, next) => {
    const id = req.params[param]
    if (!isValidObjectId(id)) return res.status(400).json({ error: 'Invalid ID format' })
    try {
        const doc = await model.findById(id)
        if (!doc) return res.status(404).json({ error: 'Not found' })
        const user = currentUser(req)
        const owner = doc[ownerField]
        if (!isAdmin(user) && (!owner || String(owner) !== String(user._id))) return forbidden(res)
        return next()
    } catch (error) {
        return next(error)
    }
}
