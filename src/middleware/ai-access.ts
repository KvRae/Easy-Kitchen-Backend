import { RequestHandler } from 'express'
import { legacyAppsAllowed } from '../config'
import { isVerified } from '../services/accounts'
import { currentUser, requireAuth } from './auth'

const UPDATE_MESSAGE = 'Please update Easy Kitchen to keep using the AI chef.\n\n'
    + 'Mettez à jour Easy Kitchen pour continuer à utiliser le chef IA.\n\n'
    + 'يرجى تحديث Easy Kitchen لمواصلة استخدام الطاهي الذكي.'

// The AI is for accounts with a confirmed email. App versions before 1.2 don't send an account:
// they are let through until LEGACY_APPS_UNTIL, with a lower limit.
export const aiAccess: RequestHandler = (req, res, next) => {
    if (!req.get('Authorization')) {
        if (legacyAppsAllowed()) return next()
        // Those versions show this answer in the chat, but only a general message for an error
        if (req.method === 'POST' && req.path === '/chat') {
            return res.json({ reply: UPDATE_MESSAGE, remaining: 1, limit: 1 })
        }
        return res.status(401).json({ error: 'Please update the app and sign in to use the AI.', code: 'sign_in' })
    }
    return requireAuth(req, res, (error?: unknown) => {
        if (error) return next(error)
        if (isVerified(currentUser(req))) return next()
        return res.status(403).json({ error: 'Confirm your email to use the AI.', code: 'email_unverified' })
    })
}
