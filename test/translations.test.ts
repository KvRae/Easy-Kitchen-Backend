import { test } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'fs'
import { request } from './helpers'
import app from '../src/app'
import { TRANSLATION_LANGUAGES, Translations, translationPath } from '../src/services/translations'

const read = (language: typeof TRANSLATION_LANGUAGES[number]): Translations =>
    JSON.parse(readFileSync(translationPath(language), 'utf8'))
const count = (text: string) => text.split('#').length - 1

for (const language of TRANSLATION_LANGUAGES) {
    test(`${language}: the file is sent compressed, then not again until it changes`, async () => {
        const first = await request(app).get(`/api/translations/${language}`).set('Accept-Encoding', 'gzip').expect(200)
        assert.equal(first.headers['content-encoding'], 'gzip')
        assert.deepEqual(first.body, read(language))
        await request(app).get(`/api/translations/${language}`).set('If-None-Match', first.headers.etag).expect(304)
        await request(app).get(`/api/translations/${language}`).set('If-None-Match', 'W/"old"').expect(200)
    })

    test(`${language}: phones that can't unpack it get plain JSON`, async () => {
        const plain = await request(app).get(`/api/translations/${language}`).set('Accept-Encoding', 'identity').expect(200)
        assert.equal(plain.headers['content-encoding'], undefined)
        assert.deepEqual(plain.body, read(language))
    })

    test(`${language}: keys are what the app looks up, and no text is empty`, () => {
        const { steps, ...texts } = read(language)
        for (const [section, entries] of Object.entries(texts)) {
            assert.ok(Object.keys(entries).length > 0, section)
            for (const [english, text] of Object.entries(entries)) {
                assert.equal(english, english.trim().replace(/\s+/g, ' ').toLowerCase())
                assert.ok(text.trim(), `${section}: ${english}`)
            }
        }
        for (const [id, list] of Object.entries(steps)) assert.ok(list.length > 0 && list.every((step) => step.trim()), id)
    })

    test(`${language}: measures keep all their numbers, first when the English is`, () => {
        for (const [english, text] of Object.entries(read(language).measures)) {
            assert.ok(!/\d/.test(text), `${english} -> ${text}`)
            assert.equal(count(text), count(english), `${english} -> ${text}`)
            // The app changes the leading number when people change the servings
            if (english.startsWith('#')) assert.ok(text.startsWith('#'), `${english} -> ${text}`)
            if (/^#\s*(-|–|to)\s*#(?!-ounce can)/.test(english)) assert.match(text, /^#[-–]#/, `${english} -> ${text}`)
        }
    })
}

test('other languages, and paths, are not found', async () => {
    await request(app).get('/api/translations/de').expect(404)
    await request(app).get('/api/translations/..%2Fpackage').expect(404)
})
