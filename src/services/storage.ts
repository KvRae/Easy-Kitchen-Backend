import crypto from 'crypto'

// Photos from users are kept in object storage that speaks the S3 protocol (Cloudflare R2, Backblaze B2, AWS S3...). Phones
// download them from there, not from this server, whose own disk is emptied at every deploy.
const TIMEOUT_MS = 15_000

interface Settings { endpoint: string, bucket: string, publicUrl: string, region: string, id: string, secret: string }

function settings(): Settings | null {
    const { MEDIA_ENDPOINT, MEDIA_BUCKET, MEDIA_PUBLIC_URL, MEDIA_REGION, MEDIA_ACCESS_KEY_ID, MEDIA_SECRET_ACCESS_KEY } = process.env
    if (!MEDIA_ENDPOINT || !MEDIA_BUCKET || !MEDIA_PUBLIC_URL || !MEDIA_ACCESS_KEY_ID || !MEDIA_SECRET_ACCESS_KEY) return null
    return {
        endpoint: MEDIA_ENDPOINT.replace(/\/+$/, ''), bucket: MEDIA_BUCKET, publicUrl: MEDIA_PUBLIC_URL.replace(/\/+$/, ''),
        region: MEDIA_REGION || 'auto', id: MEDIA_ACCESS_KEY_ID, secret: MEDIA_SECRET_ACCESS_KEY
    }
}

export class StorageError extends Error {}

export const storageConfigured = () => settings() !== null

const sha256 = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex')
const hmac = (key: string | Buffer, data: string) => crypto.createHmac('sha256', key).update(data).digest()

/** AWS Signature Version 4, which all of these services use. `headers` are signed as they are; their names in lower case. */
export function authorization(
    request: { method: string, url: string, headers: Record<string, string> },
    { id, secret, region }: Pick<Settings, 'id' | 'secret' | 'region'>
): string {
    const names = Object.keys(request.headers).sort()
    const signed = names.join(';')
    const time = request.headers['x-amz-date']
    const canonical = [
        request.method, new URL(request.url).pathname, '',
        ...names.map((name) => `${name}:${request.headers[name]}`), '', signed, request.headers['x-amz-content-sha256']
    ].join('\n')
    const scope = `${time.slice(0, 8)}/${region}/s3/aws4_request`
    const key = [region, 's3', 'aws4_request'].reduce(hmac, hmac(`AWS4${secret}`, time.slice(0, 8)))
    const signature = hmac(key, ['AWS4-HMAC-SHA256', time, scope, sha256(canonical)].join('\n')).toString('hex')
    return `AWS4-HMAC-SHA256 Credential=${id}/${scope},SignedHeaders=${signed},Signature=${signature}`
}

async function send(method: 'GET' | 'PUT' | 'DELETE', key: string, body?: Buffer): Promise<Response> {
    const store = settings()
    if (!store) throw new StorageError('not configured')
    const url = `${store.endpoint}/${store.bucket}/${key}`
    const headers = {
        'x-amz-content-sha256': sha256(body ?? ''),
        'x-amz-date': new Date().toISOString().replace(/[-:]|\.\d{3}/g, '')
    }
    let response: Response
    try {
        response = await fetch(url, {
            method, signal: AbortSignal.timeout(TIMEOUT_MS), ...(body ? { body: new Uint8Array(body) } : {}),
            headers: {
                ...headers, authorization: authorization({ method, url, headers: { ...headers, host: new URL(url).host } }, store),
                // A photo never changes: another one gets another key
                ...(body ? { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=31536000, immutable' } : {})
            }
        })
    } catch (error) {
        throw new StorageError(error instanceof Error ? error.message : 'no answer')
    }
    if (!response.ok && response.status !== 404) throw new StorageError(`${method} answered ${response.status}`)
    return response
}

/** Returns the key of the photo. It can't be guessed, because the photo isn't public before it has been checked. */
export async function savePhoto(jpeg: Buffer): Promise<string> {
    const key = `recipes/${crypto.randomBytes(16).toString('hex')}.jpg`
    const { ok } = await send('PUT', key, jpeg)
    if (!ok) throw new StorageError('no such bucket')
    return key
}

/** Null when it is gone. */
export async function readPhoto(key: string): Promise<Buffer | null> {
    const response = await send('GET', key)
    return response.ok ? Buffer.from(await response.arrayBuffer()) : null
}

/** Never throws: what called this is done either way. */
export async function deletePhotos(...keys: (string | undefined)[]) {
    await Promise.all(keys.filter((key): key is string => Boolean(key)).map((key) => send('DELETE', key).catch((error) =>
        console.error('Could not delete a photo:', key, error instanceof Error ? error.message : ''))))
}

export const photoUrl = (key: string) => `${settings()?.publicUrl ?? ''}/${key}`

/** The photo without its hidden details, such as the place where it was taken. Null when it isn't a whole JPEG. */
export function cleanJpeg(jpeg: Buffer): Buffer | null {
    if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return null
    const kept = [jpeg.subarray(0, 2)]
    let at = 2
    while (at + 4 <= jpeg.length) {
        if (jpeg[at] !== 0xff) return null
        const type = jpeg[at + 1]
        // The picture itself starts, and goes on until the end
        if (type === 0xda) return Buffer.concat([...kept, jpeg.subarray(at)])
        const end = at + 2 + jpeg.readUInt16BE(at + 2)
        if (end <= at + 3 || end > jpeg.length) return null
        // APP1 to APP15 and comments, except Adobe's APP14, which tells how to read the colours
        if (!((type >= 0xe1 && type <= 0xef && type !== 0xee) || type === 0xfe)) kept.push(jpeg.subarray(at, end))
        at = end
    }
    return null
}
