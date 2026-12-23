// Brevo's web API. Render's free plan blocks the SMTP ports, so nodemailer and Gmail don't work there.
const BREVO_URL = 'https://api.brevo.com/v3/smtp/email'
const TIMEOUT_MS = 10_000

export interface Email {
    to: string
    subject: string
    html: string
    // Emails without a text version are more likely to be treated as spam
    text: string
}

// Never throws: returns false when the email was not accepted
export async function sendEmail({ to, subject, html, text }: Email): Promise<boolean> {
    const { BREVO_API_KEY, EMAIL_FROM } = process.env
    if (!BREVO_API_KEY || !EMAIL_FROM) {
        console.error('BREVO_API_KEY and EMAIL_FROM are needed to send emails')
        return false
    }
    try {
        const response = await fetch(BREVO_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json', 'api-key': BREVO_API_KEY },
            signal: AbortSignal.timeout(TIMEOUT_MS),
            body: JSON.stringify({
                sender: { name: 'Easy Kitchen', email: EMAIL_FROM },
                to: [{ email: to }],
                subject,
                htmlContent: html,
                textContent: text
            })
        })
        if (response.ok) return true
        // The code says what to fix (unauthorized, not_enough_credits...). The message may repeat an address.
        const { code } = await response.json().catch(() => ({})) as { code?: string }
        console.error('Email refused by Brevo:', response.status, code ?? '')
    } catch (error) {
        console.error('Could not reach Brevo:', error instanceof Error ? error.message : error)
    }
    return false
}
