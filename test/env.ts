import fs from 'fs'
import os from 'os'
import path from 'path'

// Imported before the app, which reads part of its configuration while loading
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123'
process.env.BREVO_API_KEY = 'test-brevo-key'
process.env.EMAIL_FROM = 'sender@example.com'
process.env.CLIENT_ID = 'test-client-id'

export const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'easy-kitchen-uploads-'))
process.env.UPLOAD_DIR = UPLOAD_DIR
