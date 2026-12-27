import { RecipePicture } from '../models/communityRecipe'
import { Part, generate } from './gemini'

const COMMONS = 'https://commons.wikimedia.org/w/api.php'
// Searches free pictures of many sites. Without an account it allows 10 searches a day, so it comes second.
const OPENVERSE = 'https://api.openverse.org/v1/images/'
const TIMEOUT_MS = 15_000
const CANDIDATES = 5
const MIN_WIDTH = 900
const MAX_BYTES = 1024 * 1024
// Licences that allow use in an app when the author is named. Not the ones with NC (no commercial use) or ND.
const FREE_LICENSE = /^(CC0|CC BY(-SA)? \d(\.\d)?( .*)?|Public domain)$/i

interface CommonsPage {
    index?: number
    imageinfo?: {
        width: number
        mime: string
        thumburl?: string
        descriptionurl: string
        extmetadata?: Record<string, { value?: unknown } | undefined>
    }[]
}

/** `preview` is a small copy, enough to choose from. */
export interface Candidate extends RecipePicture { preview: string }

/** Not finding a picture is an empty list. An error means that it is worth trying again later. */
export class PictureSearchError extends Error {}

const agent = () => ({ 'user-agent': process.env.WIKIMEDIA_USER_AGENT || 'recipe-pictures/1.0' })

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' }
const plain = (html: unknown) => String(html ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Math.min(Number(code), 0x10ffff)))
    .replace(/&(\w+);/g, (all, name) => ENTITIES[name] ?? all)
    .replace(/\s+/g, ' ').trim().slice(0, 150)

const withoutQuery = (url: string) => url.split('?')[0]

function fromCommons({ imageinfo }: CommonsPage): Candidate | null {
    const image = imageinfo?.[0]
    const meta = image?.extmetadata ?? {}
    const license = plain(meta.LicenseShortName?.value)
    if (!image?.thumburl || image.width < MIN_WIDTH || image.mime !== 'image/jpeg' || !FREE_LICENSE.test(license)) return null
    const licenseUrl = plain(meta.LicenseUrl?.value)
    const url = withoutQuery(image.thumburl)
    return {
        url,
        // One of the sizes that Wikimedia keeps ready
        preview: url.replace('/960px-', '/330px-'),
        page: withoutQuery(image.descriptionurl),
        author: plain(meta.Artist?.value) || 'Wikimedia Commons',
        license,
        ...(licenseUrl.startsWith('https://') ? { licenseUrl } : {})
    }
}

async function getJson<T>(url: string): Promise<T> {
    try {
        const response = await fetch(url, { headers: agent(), signal: AbortSignal.timeout(TIMEOUT_MS) })
        if (!response.ok) throw new Error(`answered ${response.status}`)
        return await response.json() as T
    } catch (error) {
        throw new PictureSearchError(error instanceof Error ? error.message : 'no answer')
    }
}

async function searchCommons(dish: string): Promise<Candidate[]> {
    const answer = await getJson<{ error?: { code?: string }, query?: { pages?: CommonsPage[] } }>(`${COMMONS}?${new URLSearchParams({
        action: 'query', format: 'json', formatversion: '2',
        generator: 'search', gsrnamespace: '6', gsrlimit: '15', gsrsearch: `${dish} filetype:bitmap`,
        prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '960',
        iiextmetadatafilter: 'LicenseShortName|LicenseUrl|Artist'
    })}`)
    // Being too busy is also sent with status 200
    if (answer.error) throw new PictureSearchError(answer.error.code ?? 'refused')
    return (answer.query?.pages ?? [])
        .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
        .map(fromCommons)
        .filter((picture): picture is Candidate => picture !== null)
}

interface OpenverseImage {
    url: string
    thumbnail: string
    foreign_landing_url: string
    creator?: string | null
    license: string
    license_version?: string | null
    license_url?: string | null
    width?: number | null
}

const COMMONS_FILE = /^(https:\/\/upload\.wikimedia\.org\/wikipedia\/commons)\/(\w\/\w\w)\/([^/]+)$/

function fromOpenverse(image: OpenverseImage): Candidate | null {
    const names: Record<string, string> = { by: 'CC BY', 'by-sa': 'CC BY-SA', cc0: 'CC0', pdm: 'Public domain' }
    const name = names[image.license]
    if (!name || !image.url?.startsWith('https://') || (image.width ?? 0) < MIN_WIDTH) return null
    const url = withoutQuery(image.url)
    const licenseUrl = image.license_url ?? ''
    return {
        // The full picture of Wikimedia can be 10 MB
        url: url.replace(COMMONS_FILE, '$1/thumb/$2/$3/960px-$3'),
        preview: image.thumbnail,
        page: image.foreign_landing_url,
        author: plain(image.creator) || 'Unknown photographer',
        license: name.startsWith('CC BY') && image.license_version ? `${name} ${image.license_version}` : name,
        ...(licenseUrl.startsWith('https://') ? { licenseUrl } : {})
    }
}

const searchOpenverse = async (dish: string): Promise<Candidate[]> =>
    ((await getJson<{ results?: OpenverseImage[] }>(`${OPENVERSE}?${new URLSearchParams({
        q: dish, license: 'by,by-sa,cc0,pdm', source: 'wikimedia,flickr', extension: 'jpg', page_size: '10', mature: 'false'
    })}`)).results ?? []).map(fromOpenverse).filter((picture): picture is Candidate => picture !== null)

const MAX_SEARCHES = 3

/** What to search, best first. "Bsissa with Walnuts" finds nothing where "Bsissa" does. */
export function pictureSearches(...names: string[]): string[] {
    const tidy = names.map((name) => name.trim().toLowerCase())
    const short = tidy.map((name) => name.split(/\s+(?:with|and|in|on|avec|et|aux?|à)\s+|[,(&]/)[0].trim())
    return [...new Set([tidy[0], ...short])].filter((name) => name.length > 2).slice(0, MAX_SEARCHES)
}

/** Pictures for the first of the searches that has any. */
export async function searchPictures(searches: string[]): Promise<Candidate[]> {
    for (const search of searches) {
        const found = await searchOnce(search)
        if (found.length) return found
    }
    return []
}

async function searchOnce(dish: string): Promise<Candidate[]> {
    let found: Candidate[] = []
    try {
        found = await searchCommons(dish)
    } catch (error) {
        // Wikimedia often answers that its search is too busy
        console.error('Wikimedia search failed:', (error as Error).message)
    }
    return (found.length ? found : await searchOpenverse(dish)).slice(0, CANDIDATES)
}

/** A picture as shown to the AI. */
export interface LoadedPicture { picture: RecipePicture, part: Part }

export const loadedJpeg = (picture: RecipePicture, jpeg: Buffer): LoadedPicture =>
    ({ picture, part: { inlineData: { mimeType: 'image/jpeg', data: jpeg.toString('base64') } } })

export const downloadPictures = async (candidates: Candidate[]): Promise<LoadedPicture[]> =>
    (await Promise.all(candidates.map(download))).filter((item): item is LoadedPicture => item !== null)

async function download({ preview, ...picture }: Candidate): Promise<LoadedPicture | null> {
    try {
        const response = await fetch(preview, { headers: agent(), signal: AbortSignal.timeout(TIMEOUT_MS) })
        if (!response.ok) return null
        const bytes = Buffer.from(await response.arrayBuffer())
        if (bytes.length > MAX_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
        return loadedJpeg(picture, bytes)
    } catch {
        return null
    }
}

export const PICTURE_RULES = 'It must clearly show this dish, look appetising, and have no recognisable people, logo, watermark or large '
    + 'text. A garnish or side ingredient may be missing. Among those that fit, take the most beautiful one. '
    + 'Answer 0 when none fits: a wrong picture is worse than none.'

/** The best looking picture that really shows the dish, or null when none does. Costs one AI request. */
export async function choosePicture(dish: string, ingredients: string[], candidates: Candidate[]): Promise<RecipePicture | null> {
    const loaded = await downloadPictures(candidates)
    if (!loaded.length) throw new PictureSearchError('no picture could be downloaded')
    const text = await generate({
        parts: [
            ...loaded.map(({ part }) => part),
            {
                text: `These are ${loaded.length} photos, numbered from 1. Choose the one for the recipe ${JSON.stringify(dish)}, `
                    + `made with ${JSON.stringify(ingredients)}. ${PICTURE_RULES}`
            }
        ],
        config: {
            responseMimeType: 'application/json', temperature: 0, maxOutputTokens: 100,
            responseSchema: { type: 'OBJECT', properties: { photo: { type: 'INTEGER' } }, required: ['photo'] }
        }
    })
    const { photo } = JSON.parse(text) as { photo?: unknown }
    return typeof photo === 'number' ? loaded[photo - 1]?.picture ?? null : null
}
