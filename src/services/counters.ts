import crypto from 'crypto'
import { jwtSecret } from '../config'
import { UsageCounter } from '../models/usageCounter'

const KEEP_MS = 2 * 24 * 60 * 60 * 1000

// Addresses, emails and device ids are only stored in a form that can't be read back
export const hidden = (value: string) => crypto.createHmac('sha256', jwtSecret()).update(value).digest('base64url')

const isDuplicateKey = (error: unknown) => (error as { code?: number }).code === 11000

// Adds one unless the limit is reached. A counter at its limit doesn't match the filter,
// so the upsert tries to insert it again and MongoDB refuses the duplicate.
async function take(key: string, limit: number): Promise<number | null> {
    if (limit < 1) return null
    for (let attempt = 0; ; attempt++) {
        try {
            const usage = await UsageCounter.findOneAndUpdate(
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

export async function giveBack(keys: string[]): Promise<void> {
    await UsageCounter.updateMany({ _id: { $in: keys }, count: { $gt: 0 } }, { $inc: { count: -1 } })
}

export interface Limit<Code extends string> {
    key: string
    limit: number
    code: Code
}

// Adds one to every counter, or to none of them when one is full. Then `full` names the first full one.
export async function takeAll<Code extends string>(
    limits: Limit<Code>[]
): Promise<{ counts: number[], full?: undefined } | { full: Code }> {
    const counts: number[] = []
    for (const { key, limit, code } of limits) {
        const count = await take(key, limit)
        if (count === null) {
            await giveBack(limits.slice(0, counts.length).map((taken) => taken.key))
            return { full: code }
        }
        counts.push(count)
    }
    return { counts }
}

export async function used(key: string): Promise<number> {
    const usage = await UsageCounter.findById(key)
    return usage ? usage.count : 0
}
