import { setting } from '../config'
import { Limit, giveBack, hidden, takeAll, used } from './counters'

export type AiKind = 'chat' | 'scan'
export type LimitCode = 'device_limit' | 'account_limit' | 'network_limit' | 'app_limit'

// Who is asking. App versions before 1.2 don't send an account.
export interface AiUser {
    device: string
    account: string | null
}

// Read when used, so a changed setting needs no new code.
// The same number applies to each device and to each account, whichever runs out first.
export function dailyLimit(kind: AiKind, { account }: AiUser): number {
    const limit = kind === 'chat' ? setting('AI_CHAT_PER_DEVICE', 5) : setting('AI_SCANS_PER_DEVICE', 5)
    // Without an account the device id is easy to change, so there is less to gain from it
    return account ? limit : Math.min(limit, setting('AI_REQUESTS_WITHOUT_ACCOUNT', 2))
}
// Device ids are chosen by the client, so this limits someone who keeps making up new ones.
// It is higher because homes and mobile networks share an address.
const networkLimit = () => setting('AI_REQUESTS_PER_NETWORK', 30)
// Gemini's free plan allows 20 requests a day for the whole project
const appLimit = () => setting('AI_REQUESTS_PER_DAY', 20)

// Gemini's daily quota starts again at midnight Pacific time, so these limits do too
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })

function ownLimits(kind: AiKind, user: AiUser): Limit<LimitCode>[] {
    const limit = dailyLimit(kind, user)
    const limits: Limit<LimitCode>[] = [
        { key: `${today()}|${kind}|${hidden(user.device)}`, limit, code: 'device_limit' }
    ]
    if (user.account) {
        limits.push({ key: `${today()}|${kind}|account|${hidden(user.account)}`, limit, code: 'account_limit' })
    }
    return limits
}

export interface Allowance {
    remaining: number
    // For a request that failed through no fault of the user. The app's own total stays used,
    // because the request may have counted at Google.
    refund: () => Promise<void>
}

export async function reserve(kind: AiKind, user: AiUser, ip: string): Promise<Allowance | LimitCode> {
    const own = ownLimits(kind, user)
    const network: Limit<LimitCode> = { key: `${today()}|network|${hidden(ip)}`, limit: networkLimit(), code: 'network_limit' }
    const result = await takeAll([...own, network, { key: `${today()}|app`, limit: appLimit(), code: 'app_limit' }])
    if (result.full) return result.full

    const most = Math.max(...result.counts.slice(0, own.length))
    return {
        remaining: Math.max(0, dailyLimit(kind, user) - most),
        refund: () => giveBack([...own, network].map(({ key }) => key))
    }
}

/**
 * Takes one request of the app's daily total for reviewing a shared recipe. Reviews have a lower total
 * of their own, so that they leave some for the chef and the scans. False when there is none left today.
 */
export async function reserveReview(): Promise<boolean> {
    const { full } = await takeAll([
        { key: `${today()}|review`, limit: setting('AI_REVIEWS_PER_DAY', 8), code: 'app_limit' },
        { key: `${today()}|app`, limit: appLimit(), code: 'app_limit' }
    ])
    return !full
}

export async function remaining(kind: AiKind, user: AiUser): Promise<number> {
    const counts = await Promise.all(ownLimits(kind, user).map(({ key }) => used(key)))
    return Math.max(0, dailyLimit(kind, user) - Math.max(...counts))
}
