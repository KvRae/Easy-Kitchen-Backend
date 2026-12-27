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

// A recipe with the author's photo comes as a form: `recipe` holds the JSON and `photo` the JPEG. Without one it is plain JSON.
export const recipeUpload: RequestHandler = (req, res, next) =>
    multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024, files: 1, fields: 1, fieldSize: 100 * 1024 } })
        .single('photo')(req, res, (error: unknown) => {
            const refuse = (reason: string) => res.status(400).json({ error: reason, code: 'invalid' })
            if (error instanceof multer.MulterError) return refuse(error.message)
            if (error) return next(error)
            if (!req.is('multipart/form-data')) return next()
            try {
                const recipe: unknown = JSON.parse(req.body.recipe)
                if (!recipe || typeof recipe !== 'object') return refuse('recipe must be a JSON object')
                req.body = recipe
            } catch {
                return refuse('recipe must be JSON')
            }
            return next()
        })

export const sendImage = (res: Response, folder: string, imageName: string) => {
    if (!FOLDER.test(folder) || path.basename(imageName) !== imageName || imageName.startsWith('.')) {
        return res.status(400).json({ error: 'Invalid image path' })
    }
    return res.sendFile(path.join(folder, imageName), { root: uploadRoot() }, (error) => {
        if (error && !res.headersSent) res.status(404).json({ error: 'Image not found' })
    })
}
