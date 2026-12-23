import crypto from 'crypto'
import { Types } from 'mongoose'
import { jwtSecret, setting } from '../config'
import { confirmEmailMessage } from '../emails/codes'
import { EmailCode, EmailCodeDocument } from '../models/emailCode'
import { Limit, giveBack, hidden, takeAll } from './counters'
import { sendEmail } from './email'
import { randomToken, safeEqual, sha256 } from './tokens'

const TTL_MS = 15 * 60 * 1000
const MAX_ATTEMPTS = 5
const HOUR_MS = 60 * 60 * 1000

// Keyed, because a plain hash of a six-digit code could be reversed from a database dump
const hashCode = (token: string, code: string) =>
    crypto.createHmac('sha256', jwtSecret()).update(`email:${token}:${code}`).digest('hex')

type Full = 'full'

// Brevo's free plan sends 300 emails a day. The rest is left for password resets.
function limits(email: string, ip: string): Limit<Full>[] {
    const day = new Date().toISOString().slice(0, 10)
    const hour = Math.floor(Date.now() / HOUR_MS)
    return [
        { key: `email|${hour}|${hidden(email.toLowerCase())}`, limit: 5, code: 'full' },
        { key: `email|${day}|network|${hidden(ip)}`, limit: setting('EMAIL_CODES_PER_NETWORK', 20), code: 'full' },
        { key: `email|${day}|all`, limit: setting('EMAIL_CODES_PER_DAY', 200), code: 'full' }
    ]
}

interface Request {
    email: string
    username: string
    ip: string
    // Exactly one of these. The password is only hashed once the limits allow the email.
    user?: Types.ObjectId
    passwordHash?: () => Promise<string>
}

// Sends a code. The returned token must come back with it, so only the app that asked can use the code.
export async function sendCode(
    { email, username, ip, user, passwordHash }: Request
): Promise<{ token: string } | 'too_many' | 'failed'> {
    const counters = limits(email, ip)
    if ((await takeAll(counters)).full) return 'too_many'

    const code = String(crypto.randomInt(100000, 1000000))
    const token = randomToken()
    const record = await EmailCode.create({
        email,
        ...(user ? { user } : {}),
        ...(passwordHash ? { signUp: { username, passwordHash: await passwordHash() } } : {}),
        tokenHash: sha256(token),
        codeHash: hashCode(token, code),
        expiresAt: new Date(Date.now() + TTL_MS)
    })
    if (await sendEmail({ to: email, ...confirmEmailMessage(username, code) })) return { token }

    await EmailCode.deleteOne({ _id: record._id })
    await giveBack(counters.map(({ key }) => key))
    return 'failed'
}

// Returns what was confirmed, once. `user` is the signed-in account, or null for a sign-up.
export async function confirmCode(
    token: string, code: string, user: Types.ObjectId | null
): Promise<EmailCodeDocument | 'expired' | 'wrong_code'> {
    // The attempt is counted before comparing, so parallel guesses cannot exceed the limit
    const record = await EmailCode.findOneAndUpdate(
        {
            tokenHash: sha256(token),
            user: user ?? { $exists: false },
            attempts: { $lt: MAX_ATTEMPTS },
            expiresAt: { $gt: new Date() }
        },
        { $inc: { attempts: 1 } },
        { new: true }
    )
    if (!record) return 'expired'
    if (!safeEqual(record.codeHash, hashCode(token, code))) return 'wrong_code'
    // Deleting it decides which of two requests at once wins
    return await EmailCode.findOneAndDelete({ _id: record._id }) ?? 'expired'
}
