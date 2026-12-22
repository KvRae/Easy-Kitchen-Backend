import { Request, RequestHandler, Response } from 'express'
import { AiKind, LimitCode, deviceLimit, remaining, reserve } from '../services/aiUsage'
import { GeminiError, GeminiProblem, Part, geminiConfigured, generate } from '../services/gemini'

const DEVICE_ID = /^[\w-]{16,64}$/
// A question from cook mode carries the whole recipe
const MAX_MESSAGE = 12_000
const MAX_ITEMS = 40

const CHEF = 'You are a professional, world-class executive chef. Your goal is to help users in the kitchen by '
    + 'providing expert culinary advice, detailed recipes, cooking techniques, and encouragement. Your tone should be '
    + 'helpful, professional, and passionate about food. Politely decline requests that have nothing to do with food '
    + 'or cooking. Always reply in the language of the user\'s question, even when any context notes around it are in English.'

const FORMAT = 'Use short generic English grocery names as they appear in recipe ingredient lists '
    + '(e.g. "Eggs", "Milk", "Cheddar Cheese", "Red Pepper", "Chicken Breast"), no brand names, no quantities, '
    + `each food once, at most ${MAX_ITEMS} items. If you see no food, return no items.`

const SCAN_PROMPTS: Record<string, string | undefined> = {
    fridge: 'This is a photo of a fridge, cupboard or kitchen counter. List the distinct food ingredients you can see. '
        + 'Skip containers whose contents you can\'t identify, and non-food items. '
        + `Use confidence "low" when you are guessing. ${FORMAT}`,
    receipt: 'This is a photo of a grocery receipt, possibly in a language other than English. List the food and drink '
        + 'items that were bought, turning abbreviated or foreign receipt lines into generic English grocery names '
        + '(e.g. "ORG BNLS CHKN BRST" -> "Chicken Breast", "LAIT DEMI-ECR" -> "Milk"). Skip non-food lines (bags, '
        + 'cleaning products, toiletries), prices, discounts, totals and taxes. '
        + `Use confidence "low" when an abbreviation is unclear. ${FORMAT}`
}

const SCAN_CONFIG = {
    responseMimeType: 'application/json',
    temperature: 0.1,
    maxOutputTokens: 1200,
    responseSchema: {
        type: 'OBJECT',
        properties: {
            items: {
                type: 'ARRAY',
                items: {
                    type: 'OBJECT',
                    properties: {
                        name: { type: 'STRING' },
                        confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] }
                    },
                    required: ['name', 'confidence']
                }
            }
        },
        required: ['items']
    }
}

const LIMITS: Record<LimitCode, string> = {
    device_limit: 'You have used all your AI requests for today.',
    network_limit: 'Too many AI requests from this network today.',
    app_limit: 'The daily AI quota has been reached. Please come back tomorrow.'
}

const PROBLEMS: Record<GeminiProblem, { status: number, error: string, code?: LimitCode }> = {
    // The app already tells people to come back tomorrow for this code
    quota: { status: 429, error: LIMITS.app_limit, code: 'app_limit' },
    busy: { status: 503, error: 'The AI is busy right now. Please try again later.' },
    blocked: { status: 422, error: 'The AI could not process this request.' },
    unavailable: { status: 502, error: 'The AI is not available right now. Please try again later.' }
}

const deviceId = (req: Request) => {
    const id = req.get('X-Device-Id') || ''
    return DEVICE_ID.test(id) ? id : null
}

// Checks the limits, asks Gemini and answers. A failure that isn't the user's fault costs them nothing.
async function answer(
    req: Request, res: Response, kind: AiKind,
    ask: () => Promise<Record<string, unknown>>
) {
    const device = deviceId(req)
    if (!device) return res.status(400).json({ error: 'X-Device-Id is missing or invalid', code: 'invalid' })
    if (!geminiConfigured()) {
        console.error('GEMINI_API_KEY is not set')
        return res.status(503).json({ error: PROBLEMS.unavailable.error, code: 'unavailable' })
    }

    const limit = deviceLimit(kind)
    const allowance = await reserve(kind, device, req.ip || '')
    if (typeof allowance === 'string') {
        const left = allowance === 'device_limit' ? 0 : await remaining(kind, device)
        return res.status(429).json({ error: LIMITS[allowance], code: allowance, remaining: left, limit })
    }
    try {
        return res.json({ ...await ask(), remaining: allowance.remaining, limit })
    } catch (error) {
        const problem = error instanceof GeminiError ? error.problem : 'unavailable'
        // Never log the question or the photo
        console.error(`AI ${kind} failed:`, problem, error instanceof Error ? error.message : '')
        const refunded = problem !== 'blocked'
        if (refunded) await allowance.refund()
        return res.status(PROBLEMS[problem].status).json({
            error: PROBLEMS[problem].error,
            code: PROBLEMS[problem].code ?? problem,
            remaining: allowance.remaining + (refunded ? 1 : 0),
            limit
        })
    }
}

export const chat: RequestHandler = async (req, res, next) => {
    const message: unknown = req.body.message
    if (typeof message !== 'string' || !message.trim() || message.length > MAX_MESSAGE) {
        return res.status(400).json({ error: `message must be 1 to ${MAX_MESSAGE} characters`, code: 'invalid' })
    }
    try {
        return await answer(req, res, 'chat', async () => ({
            reply: await generate({
                system: CHEF,
                parts: [{ text: message }],
                config: { maxOutputTokens: 2048 }
            })
        }))
    } catch (error) {
        return next(error)
    }
}

function readItems(text: string): { name: string, confidence: string }[] {
    const { items } = JSON.parse(text) as { items?: { name?: unknown, confidence?: unknown }[] }
    if (!Array.isArray(items)) return []
    return items
        .filter((item) => typeof item?.name === 'string' && item.name.trim())
        .slice(0, MAX_ITEMS)
        .map((item) => ({
            name: String(item.name).trim(),
            confidence: item.confidence === 'high' || item.confidence === 'low' ? item.confidence : 'medium'
        }))
}

export const scan: RequestHandler = async (req, res, next) => {
    const prompt = typeof req.query.source === 'string' ? SCAN_PROMPTS[req.query.source] : undefined
    const image: unknown = req.body
    if (!prompt) return res.status(400).json({ error: 'source must be fridge or receipt', code: 'invalid' })
    // Every JPEG starts with these bytes
    if (!Buffer.isBuffer(image) || image[0] !== 0xff || image[1] !== 0xd8) {
        return res.status(400).json({ error: 'The body must be a JPEG image', code: 'invalid' })
    }
    const parts: Part[] = [{ inlineData: { mimeType: 'image/jpeg', data: image.toString('base64') } }, { text: prompt }]
    try {
        return await answer(req, res, 'scan', async () => ({
            items: readItems(await generate({ parts, config: SCAN_CONFIG }))
        }))
    } catch (error) {
        return next(error)
    }
}

export const limits: RequestHandler = async (req, res, next) => {
    const device = deviceId(req)
    if (!device) return res.status(400).json({ error: 'X-Device-Id is missing or invalid', code: 'invalid' })
    try {
        const [chatLeft, scansLeft] = await Promise.all([remaining('chat', device), remaining('scan', device)])
        return res.json({
            chat: { remaining: chatLeft, limit: deviceLimit('chat') },
            scan: { remaining: scansLeft, limit: deviceLimit('scan') }
        })
    } catch (error) {
        return next(error)
    }
}
