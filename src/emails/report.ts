import { ReportReason } from '../models/report'

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

const REASONS: Record<ReportReason, string> = {
    unsafe: 'Unsafe, or missing an allergen',
    offensive: 'Offensive text or name',
    wrong: 'Mistakes in the recipe',
    picture: 'Wrong picture',
    copied: 'Copied from someone else',
    removal: 'Asks to remove their photo or recipe',
    other: 'Something else'
}

export interface ReportEmail {
    recipe: string
    id: string
    author?: string
    reason: ReportReason
    details: string
    reports: number
    hidden: boolean
    /** Only for community recipes. */
    manageUrl?: string
}

/** Tells the owner of the app about a report. Everything written by users is escaped. */
export function reportEmail({ recipe, id, author, reason, details, reports, hidden, manageUrl }: ReportEmail) {
    const rows: [string, string][] = [
        ['Recipe', recipe],
        ['Shared by', author ?? 'Not a community recipe'],
        ['Reason', REASONS[reason]],
        ['Details', details || 'None'],
        ['Reports so far', String(reports)],
        ['Recipe id', id]
    ]
    const state = hidden ? 'It was reported several times, so it is hidden from the app now.' : 'It is still shown in the app.'
    const action = manageUrl ? `Hide, show or delete it: ${manageUrl}` : ''
    return {
        subject: `${reason === 'removal' ? 'Removal requested' : 'Recipe reported'}: ${recipe.replace(/[\r\n]+/g, ' ')}`,
        text: `${rows.map(([label, value]) => `${label}: ${value}`).join('\n')}\n\n${state}\n${action}`,
        html: `<!DOCTYPE html><html lang="en"><body style="font-family:Arial,sans-serif;color:#2b1c15;">
<h2>A recipe was reported</h2>
<table cellpadding="6">${rows.map(([label, value]) => `<tr><td><strong>${label}</strong></td><td>${escapeHtml(value)}</td></tr>`).join('')}</table>
<p>${state}</p>
${manageUrl ? `<p><a href="${escapeHtml(manageUrl)}">Hide, show or delete it</a></p>` : ''}
</body></html>`
    }
}
