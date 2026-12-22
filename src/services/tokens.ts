import crypto from 'crypto'
import jwt from 'jsonwebtoken'
import { Types } from 'mongoose'
import { jwtSecret } from '../config'
import { Session } from '../models/session'
import { User, UserDocument } from '../models/user'

const ACCESS_TTL_SECONDS = 15 * 60
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000
const JWT_OPTIONS = { issuer: 'easy-kitchen', audience: 'easy-kitchen-api' }

export interface TokenResponse {
    // Keeps its original name because the Android app reads it from the login response
    token: string
    refreshToken: string
    expiresIn: number
}

export const randomToken = () => crypto.randomBytes(32).toString('base64url')
export const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex')

export function safeEqual(a: string, b: string): boolean {
    const left = Buffer.from(a)
    const right = Buffer.from(b)
    return left.length === right.length && crypto.timingSafeEqual(left, right)
}

export function issueAccessToken(user: UserDocument): string {
    return jwt.sign({ ver: user.tokenVersion || 0 }, jwtSecret(), {
        ...JWT_OPTIONS,
        algorithm: 'HS256',
        subject: String(user._id),
        expiresIn: ACCESS_TTL_SECONDS
    })
}

// Throws when the token is invalid, expired or was not issued as an access token
export function verifyAccessToken(token: string): { userId: string, version: number } {
    const claims = jwt.verify(token, jwtSecret(), { ...JWT_OPTIONS, algorithms: ['HS256'] })
    if (typeof claims === 'string' || !claims.sub || typeof claims.ver !== 'number') {
        throw new Error('Not an access token')
    }
    return { userId: claims.sub, version: claims.ver }
}

const tokenResponse = (user: UserDocument, refreshToken: string): TokenResponse => ({
    token: issueAccessToken(user),
    refreshToken,
    expiresIn: ACCESS_TTL_SECONDS
})

export async function createSession(user: UserDocument): Promise<TokenResponse> {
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

function parseRefreshToken(value: unknown): { id: string, secret: string } | null {
    if (typeof value !== 'string') return null
    const parts = value.split('.')
    return parts.length === 2 && parts[0] && parts[1] ? { id: parts[0], secret: parts[1] } : null
}

// Exchanges a refresh token for a new pair, or returns null.
// Each refresh token works once. Replaying an old one means it leaked, so the session is ended.
export async function rotateSession(refreshToken: unknown): Promise<TokenResponse | null> {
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

export async function endSession(refreshToken: unknown): Promise<void> {
    const parsed = parseRefreshToken(refreshToken)
    if (parsed) await Session.deleteOne({ _id: parsed.id, tokenHash: sha256(parsed.secret) })
}

// Stores a new password hash and signs the user out everywhere
export async function replacePassword(
    userId: Types.ObjectId | string,
    passwordHash: string
): Promise<UserDocument | null> {
    const user = await User.findByIdAndUpdate(
        userId,
        { $set: { password: passwordHash }, $inc: { tokenVersion: 1 } },
        { new: true }
    )
    await Session.deleteMany({ user: userId })
    return user
}
