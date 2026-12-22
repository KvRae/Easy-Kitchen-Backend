import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { RequestHandler, Response } from 'express'
import multer from 'multer'

const EXTENSIONS: Record<string, string | undefined> = { 'image/jpeg': '.jpg', 'image/png': '.png' }
const uploadRoot = () => path.resolve(process.env.UPLOAD_DIR || './uploads')

// Folder names that may appear in an image URL: a document id or a folder of default images
const FOLDER = /^([a-f0-9]{24}|avatar|recipe)$/i

// Stores one image in <uploads>/<id>/. Run it after the ownership check, which validates the id.
export const imageUpload = (param: string): RequestHandler => {
    const upload = multer({
        storage: multer.diskStorage({
            destination: (req, file, cb) => {
                if (!FOLDER.test(req.params[param])) return cb(new Error('Invalid ID format'), '')
                const dir = path.join(uploadRoot(), req.params[param])
                fs.mkdir(dir, { recursive: true }, (error) => cb(error, dir))
            },
            filename: (req, file, cb) => cb(null, crypto.randomUUID() + EXTENSIONS[file.mimetype])
        }),
        limits: { fileSize: 1024 * 1024, files: 1 },
        fileFilter: (req, file, cb) =>
            EXTENSIONS[file.mimetype] ? cb(null, true) : cb(new Error('Only JPEG and PNG images are supported'))
    }).single('file')

    return (req, res, next) => upload(req, res, (error: unknown) =>
        error instanceof Error ? res.status(400).json({ error: error.message }) : next(error))
}

export const sendImage = (res: Response, folder: string, imageName: string) => {
    if (!FOLDER.test(folder) || path.basename(imageName) !== imageName || imageName.startsWith('.')) {
        return res.status(400).json({ error: 'Invalid image path' })
    }
    return res.sendFile(path.join(folder, imageName), { root: uploadRoot() }, (error) => {
        if (error && !res.headersSent) res.status(404).json({ error: 'Image not found' })
    })
}
