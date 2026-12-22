import { requiredEnv } from '../config'

const MODEL = 'gemini-3.5-flash-lite'
// The app gives up after 90 seconds
const TIMEOUT_MS = 60_000

// quota: the daily quota is used up. busy: too many requests this minute.
export type GeminiProblem = 'quota' | 'busy' | 'blocked' | 'unavailable'

export class GeminiError extends Error {
    constructor(readonly problem: GeminiProblem, message: string) {
        super(message)
    }
}

export type Part = { text: string } | { inlineData: { mimeType: string, data: string } }

interface GeminiRequest {
    parts: Part[]
    system?: string
    config?: Record<string, unknown>
}

interface GeminiAnswer {
    candidates?: { content?: { parts?: { text?: string }[] } }[]
    promptFeedback?: { blockReason?: string }
    error?: { details?: { violations?: { quotaId?: string }[] }[] }
}

export const geminiConfigured = () => Boolean(process.env.GEMINI_API_KEY)

export async function generate({ parts, system, config }: GeminiRequest): Promise<string> {
    let response: Response
    let answer: GeminiAnswer
    try {
        response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
            method: 'POST',
            // In a header, because addresses end up in logs
            headers: { 'content-type': 'application/json', 'x-goog-api-key': requiredEnv('GEMINI_API_KEY') },
            signal: AbortSignal.timeout(TIMEOUT_MS),
            body: JSON.stringify({
                contents: [{ role: 'user', parts }],
                ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
                ...(config ? { generationConfig: config } : {})
            })
        })
        answer = await response.json() as GeminiAnswer
    } catch (error) {
        throw new GeminiError('unavailable', error instanceof Error ? error.message : 'No answer')
    }
    if (response.status === 429) {
        const daily = answer.error?.details?.some((detail) =>
            detail.violations?.some(({ quotaId }) => quotaId?.includes('PerDay')))
        throw daily ? new GeminiError('quota', 'Daily quota reached') : new GeminiError('busy', 'Too many requests')
    }
    if (!response.ok) throw new GeminiError('unavailable', `Gemini answered ${response.status}`)

    const text = (answer.candidates?.[0]?.content?.parts ?? []).map((part) => part.text ?? '').join('').trim()
    if (!text) throw new GeminiError('blocked', answer.promptFeedback?.blockReason ?? 'Empty answer')
    return text
}
