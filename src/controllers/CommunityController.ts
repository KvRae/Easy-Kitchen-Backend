import crypto from 'crypto'
import { Request, RequestHandler } from 'express'
import { isValidObjectId } from 'mongoose'
import { jwtSecret, setting } from '../config'
import { escapeHtml, reportEmail } from '../emails/report'
import { currentUser } from '../middleware/auth'
import { CommunityRecipe, CommunityRecipeDocument, RecipeDraft } from '../models/communityRecipe'
import { Food } from '../models/food'
import { REPORT_REASONS, Report, ReportReason } from '../models/report'
import { deviceId, deviceMissing } from './AiController'
import { isVerified } from '../services/accounts'
import { hide, publicName, remove, restore, reviewWaiting } from '../services/community'
import { giveBack, hidden, takeAll } from '../services/counters'
import { sendEmail } from '../services/email'
import { StorageError, cleanJpeg, deletePhotos, savePhoto, storageConfigured } from '../services/storage'
import { MAX_INGREDIENTS, MAX_STEPS } from '../services/recipeReview'

const REPORTS_PER_DAY = 10
const LANGUAGES = ['en', 'fr', 'ar']
const today = () => new Date().toISOString().slice(0, 10)

const clean = (value: unknown, max: number) => {
    const text = typeof value === 'string' ? value.replace(/[\p{C}\s]+/gu, ' ').trim() : ''
    return text.length <= max ? text : null
}

const optional = (value: unknown, max: number) => value === undefined || value === null
    || (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max)

/** The recipe in the request, or what is wrong with it. */
function readDraft(body: Record<string, unknown>): RecipeDraft | string {
    const name = clean(body.name, 80)
    if (!name || name.length < 3) return 'name must be 3 to 80 characters'
    if (!Array.isArray(body.ingredients) || !body.ingredients.length || body.ingredients.length > MAX_INGREDIENTS) {
        return `ingredients must have 1 to ${MAX_INGREDIENTS} items`
    }
    const ingredients = body.ingredients.map((item) => ({ name: clean(item?.name, 80), measure: clean(item?.measure, 60) }))
    if (ingredients.some((item) => !item.name || item.measure === null)) {
        return 'each ingredient needs a name of at most 80 characters and a measure of at most 60'
    }
    if (!Array.isArray(body.steps) || !body.steps.length || body.steps.length > MAX_STEPS) return `steps must have 1 to ${MAX_STEPS} items`
    const steps = body.steps.map((step) => clean(step, 1000))
    if (steps.some((step) => !step)) return 'each step must be 1 to 1000 characters'
    if (!optional(body.servings, 50)) return 'servings must be 1 to 50'
    if (!optional(body.minutes, 2880)) return 'minutes must be 1 to 2880'
    return {
        name,
        ingredients: ingredients as RecipeDraft['ingredients'],
        steps: steps as string[],
        ...(body.servings ? { servings: body.servings as number } : {}),
        ...(body.minutes ? { minutes: body.minutes as number } : {})
    }
}

const toAuthor = ({ _id, draft, status, note, photoRefused, picture, createdAt }: CommunityRecipeDocument) =>
    // With what the author wrote, so that a refused recipe can be corrected and sent again
    ({ id: _id, status, note: note ?? '', image: picture?.url ?? '', photoRefused: photoRefused ?? false, createdAt, ...draft })

const NO_PHOTOS = { error: 'Photos can\'t be stored right now. Try again later, or share the recipe without one.', code: 'photo_unavailable' }

export const share: RequestHandler = async (req, res, next) => {
    const user = currentUser(req)
    if (!isVerified(user)) return res.status(403).json({ error: 'Confirm your email to share recipes.', code: 'email_unverified' })
    // The app asks before sending, so that nobody makes a recipe public by accident
    if (req.body.consent !== true) {
        return res.status(400).json({ error: 'consent must be true: the recipe will be visible to everyone', code: 'invalid' })
    }
    const draft = readDraft(req.body)
    if (typeof draft === 'string') return res.status(400).json({ error: draft, code: 'invalid' })
    const jpeg = req.file ? cleanJpeg(req.file.buffer) : undefined
    if (jpeg === null) return res.status(400).json({ error: 'photo must be a JPEG', code: 'invalid' })
    if (jpeg && !storageConfigured()) return res.status(503).json(NO_PHOTOS)
    try {
        // The app didn't get the first answer, for example because the server was waking up
        const same = await CommunityRecipe.findOne({ author: user._id, draft, status: { $in: ['waiting', 'published'] } } as never)
        if (same) return res.status(202).json({ recipe: toAuthor(same) })
        const counter = `${today()}|share|${user._id}`
        const { full } = await takeAll([{ key: counter, limit: setting('COMMUNITY_RECIPES_PER_DAY', 3), code: 'share_limit' }])
        if (full) return res.status(429).json({ error: 'You have shared enough recipes for today.', code: full })
        let photo: string | undefined
        try {
            photo = jpeg ? await savePhoto(jpeg) : undefined
            const shared = await CommunityRecipe.create({
                author: user._id, draft, ...(photo ? { photo } : {}), language: LANGUAGES.includes(req.body.language) ? req.body.language : 'en'
            } as never) as unknown as CommunityRecipeDocument
            // Takes up to a minute, so the author doesn't wait for it
            void reviewWaiting()
            return res.status(202).json({ recipe: toAuthor(shared) })
        } catch (error) {
            await giveBack([counter])
            await deletePhotos(photo)
            if (error instanceof StorageError) {
                console.error('Could not save a photo:', error.message)
                return res.status(503).json(NO_PHOTOS)
            }
            throw error
        }
    } catch (error) {
        return next(error)
    }
}

export const mine: RequestHandler = async (req, res, next) => {
    try {
        const shared = await CommunityRecipe.find({ author: currentUser(req)._id }).sort({ createdAt: -1 }).limit(100)
        return res.json({ author: publicName(currentUser(req).username), recipes: shared.map(toAuthor) })
    } catch (error) {
        return next(error)
    }
}

export const removeMine: RequestHandler = async (req, res, next) => {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid ID format', code: 'invalid' })
    try {
        const removed = await remove(req.params.id, String(currentUser(req)._id))
        return removed ? res.json({ message: 'Recipe removed' }) : res.status(404).json({ error: 'Recipe not found' })
    } catch (error) {
        return next(error)
    }
}

const moderationKey = (id: string) => crypto.createHmac('sha256', jwtSecret()).update(`moderate|${id}`).digest('base64url')

const publicUrl = () => (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:3000').replace(/\/+$/, '')

export const report: RequestHandler = async (req, res, next) => {
    const { recipe: id, reason } = req.body
    const details = clean(req.body.details, 500)
    if (typeof id !== 'string' || !isValidObjectId(id) || !REPORT_REASONS.includes(reason as ReportReason) || details === null) {
        return res.status(400).json({ error: `recipe, reason (${REPORT_REASONS.join(', ')}) and at most 500 characters of details`, code: 'invalid' })
    }
    const sentFrom = deviceId(req)
    if (!sentFrom) return deviceMissing(res)
    const device = hidden(sentFrom)
    const user = currentUser(req)
    const thank = () => res.status(201).json({ message: 'Thank you' })
    try {
        const food = await Food.findById(id)
        if (!food) return res.status(404).json({ error: 'Recipe not found' })
        // Someone who changes their report doesn't count again or send another email, unless they now ask for a removal
        const earlier = await Report.findOneAndUpdate({ recipe: id, user: user._id } as never, { reason, details })
        const asksRemoval = reason === 'removal' && earlier?.reason !== 'removal'
        if (earlier && !asksRemoval) return thank()
        // Another account on a phone that already reported this recipe. It isn't told, so as not to help get around this.
        const counted = Boolean(earlier) || await Report.exists({ recipe: id, device } as never)
        if (counted && !asksRemoval) return thank()
        const { full } = await takeAll([
            { key: `${today()}|report|${user._id}`, limit: REPORTS_PER_DAY, code: 'report_limit' },
            { key: `${today()}|report|${device}`, limit: REPORTS_PER_DAY, code: 'report_limit' }
        ])
        if (full) return res.status(429).json({ error: 'You have sent enough reports for today.', code: full })
        try {
            if (!counted) await Report.create({ recipe: id, user: user._id, device, reason, details } as never)
        } catch (error) {
            // The same report twice at the same moment
            if ((error as { code?: number }).code === 11000) return thank()
            throw error
        }

        const reports = await Report.countDocuments({ recipe: id } as never)
        const author = food.credit?.author
        const isHidden = Boolean(author) && reports >= setting('REPORTS_TO_HIDE', 3) && await hide(id)
        const to = process.env.REPORTS_EMAIL || process.env.EMAIL_FROM
        // Sign-up codes use the same daily allowance at Brevo, so reports may not take all of it
        const emails = await takeAll([{ key: `${today()}|report-emails`, limit: setting('REPORT_EMAILS_PER_DAY', 40), code: 'full' }])
        if (to && !emails.full) {
            const manageUrl = author ? `${publicUrl()}/api/community/moderate/${id}?key=${moderationKey(id)}` : undefined
            await sendEmail({ to, ...reportEmail({ recipe: food.strMeal, id, author, reason, details, reports, hidden: isHidden, manageUrl }) })
        }
        return thank()
    } catch (error) {
        return next(error)
    }
}

const page = (title: string, body: string) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>
<body style="font-family:Arial,sans-serif;max-width:560px;margin:40px auto;padding:0 16px;color:#2b1c15;"><h1>${title}</h1>${body}</body></html>`

function allowed(req: Request) {
    const given = Buffer.from(typeof req.query.key === 'string' ? req.query.key : '')
    const expected = Buffer.from(moderationKey(req.params.id))
    return isValidObjectId(req.params.id) && given.length === expected.length && crypto.timingSafeEqual(given, expected)
}

const actionButton = (action: string, label: string) =>
    `<form method="post" style="margin:12px 0;"><button name="action" value="${action}" style="padding:12px 20px;font-size:16px;">${label}</button></form>`

/** The page behind the link in a report. Opening it changes nothing, because mail programs open links by themselves. */
export const moderatePage: RequestHandler = async (req, res, next) => {
    // The address holds the key
    res.set({ 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' })
    if (!allowed(req)) return res.status(403).send(page('Link not valid', ''))
    try {
        const shared = await CommunityRecipe.findById(req.params.id)
        if (!shared) return res.status(404).send(page('This recipe was removed', ''))
        const { reviewed, draft, status, picture } = shared
        const recipe = reviewed ?? draft
        const button = status === 'published' ? ['hide', 'Hide this recipe'] : status === 'hidden' ? ['show', 'Show it again'] : null
        return res.send(page(escapeHtml(recipe.name), `<p>Status: <strong>${status}</strong></p>
${picture ? `<img src="${escapeHtml(picture.url)}" alt="" style="max-width:100%;border-radius:12px;">` : ''}
<ul>${recipe.ingredients.map((item) => `<li>${escapeHtml(`${item.measure} ${item.name}`)}</li>`).join('')}</ul>
<ol>${recipe.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>
${button ? actionButton(button[0], button[1]) : ''}
${actionButton('delete', 'Delete for good…')}`))
    } catch (error) {
        return next(error)
    }
}

export const moderate: RequestHandler = async (req, res, next) => {
    res.set({ 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' })
    if (!allowed(req)) return res.status(403).send(page('Link not valid', ''))
    try {
        if (req.body.action === 'hide') await hide(req.params.id)
        else if (req.body.action === 'show') await restore(req.params.id)
        else if (req.body.action === 'delete') {
            const shared = await CommunityRecipe.findById(req.params.id)
            if (shared) {
                return res.send(page('Delete for good?', `<p><strong>${escapeHtml((shared.reviewed ?? shared.draft).name)}</strong> and its
photo will be deleted. This can't be undone.</p>${actionButton('delete-confirmed', 'Yes, delete it')}${actionButton('view', 'No, go back')}`))
            }
        } else if (req.body.action === 'delete-confirmed') {
            await remove(req.params.id)
            return res.send(page('Deleted', '<p>The recipe is gone from the app, and so is the photo its author added.</p>'))
        } else if (req.body.action !== 'view') return res.status(400).send(page('Unknown action', ''))
        return moderatePage(req, res, next)
    } catch (error) {
        return next(error)
    }
}
