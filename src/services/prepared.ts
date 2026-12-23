import { createHash } from 'crypto'
import { Request, Response } from 'express'
import { gzipSync } from 'zlib'

/** An answer that is the same for everyone, made once and sent many times. */
export interface PreparedJson {
    json: Buffer
    gzip: Buffer
    etag: string
}

export function prepareJson(text: string): PreparedJson {
    const json = Buffer.from(text)
    return {
        json,
        gzip: gzipSync(json, { level: 9 }),
        // Weak, because the compressed and plain answers have the same content but not the same bytes
        etag: `W/"${createHash('sha256').update(json).digest('hex').slice(0, 16)}"`
    }
}

/** Sends it compressed when possible, or just a 304 when the client already has it. */
export function sendPrepared(req: Request, res: Response, file: PreparedJson) {
    // Kept by the app and checked again with If-None-Match, so an unchanged file is never sent twice
    res.set({ ETag: file.etag, 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' })
    if (req.fresh) return res.status(304).end()

    res.type('application/json')
    if (req.acceptsEncodings('gzip')) {
        res.set('Content-Encoding', 'gzip')
        return res.status(200).send(file.gzip)
    }
    return res.status(200).send(file.json)
}
