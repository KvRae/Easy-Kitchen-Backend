import crypto from 'crypto'
import { jwtSecret } from '../config'
import { AiUsage } from '../models/aiUsage'

export type AiKind = 'chat' | 'scan'
export type LimitCode = 'device_limit' | 'network_limit' | 'app_limit'

const KEEP_MS = 2 * 24 * 60 * 60 * 1000

function setting(name: string, fallback: number): number {
    const value = Number(process.env[name])
    return process.env[name] && Number.isInteger(value) && value >= 0 ? value : fallback
}

// Read when used, so a changed setting needs no new code
export const deviceLimit = (kind: AiKind) =>
    kind === 'chat' ? setting('AI_CHAT_PER_DEVICE', 5) : setting('AI_SCANS_PER_DEVICE', 5)
// Device ids are chosen by the client, so this is what stops someone who keeps making up new ones.
// It is higher because homes and mobile networks share an address.
const networkLimit = () => setting('AI_REQUESTS_PER_NETWORK', 30)
// Gemini's free plan allows 20 requests a day for the whole project
const appLimit = () => setting('AI_REQUESTS_PER_DAY', 20)

// Gemini's daily quota starts again at midnight Pacific time, so these limits do too
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
// Addresses and device ids are only stored in a form that can't be read back
const hidden = (value: string) => crypto.createHmac('sha256', jwtSecret()).update(value).digest('base64url')

const deviceKey = (kind: AiKind, device: string) => `${today()}|${kind}|${hidden(device)}`

const isDuplicateKey = (error: unknown) => (error as { code?: number }).code === 11000

// Adds one unless the limit is reached. A counter at its limit doesn't match the filter,
// so the upsert tries to insert it again and MongoDB refuses the duplicate.
async function take(key: string, limit: number): Promise<number | null> {
    if (limit < 1) return null
    for (let attempt = 0; ; attempt++) {
        try {
            const usage = await AiUsage.findOneAndUpdate(
                { _id: key, count: { $lt: limit } },
                { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(Date.now() + KEEP_MS) } },
                { new: true, upsert: true }
            )
            return usage!.count
        } catch (error) {
            if (!isDuplicateKey(error)) throw error
            // Two first requests at once also collide, and then the second try succeeds
            if (attempt > 0) return null
        }
    }
}

async function giveBack(keys: string[]): Promise<void> {
    await AiUsage.updateMany({ _id: { $in: keys }, count: { $gt: 0 } }, { $inc: { count: -1 } })
}

export interface Allowance {
    remaining: number
    // For a request that failed through no fault of the user. The app's own total stays used,
    // because the request may have counted at Google.
    refund: () => Promise<void>
}

export async function reserve(kind: AiKind, device: string, ip: string): Promise<Allowance | LimitCode> {
    const own = deviceKey(kind, device)
    const network = `${today()}|network|${hidden(ip)}`

    const used = await take(own, deviceLimit(kind))
    if (used === null) return 'device_limit'
    if (await take(network, networkLimit()) === null) {
        await giveBack([own])
        return 'network_limit'
    }
    if (await take(`${today()}|app`, appLimit()) === null) {
        await giveBack([own, network])
        return 'app_limit'
    }
    return { remaining: Math.max(0, deviceLimit(kind) - used), refund: () => giveBack([own, network]) }
}

export async function remaining(kind: AiKind, device: string): Promise<number> {
    const usage = await AiUsage.findById(deviceKey(kind, device))
    return Math.max(0, deviceLimit(kind) - (usage ? usage.count : 0))
}
