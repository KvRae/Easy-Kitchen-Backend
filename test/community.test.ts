import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert'
import { TestUser, app, as, mails, request, signUp, start, stop } from './helpers'
import { CommunityRecipe } from '../src/models/communityRecipe'
import { Food } from '../src/models/food'
import { INGREDIENT_FIELDS } from '../src/models/ingredientFields'
import { Report } from '../src/models/report'
import { UsageCounter } from '../src/models/usageCounter'
import { User } from '../src/models/user'
import { forgetCatalogue } from '../src/services/catalogue'
import { publicName, reviewWaiting } from '../src/services/community'
import { pictureSearches } from '../src/services/pictures'
import { readReview } from '../src/services/recipeReview'
import { authorization } from '../src/services/storage'
import { forgetTranslations } from '../src/services/translations'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const DRAFT = {
    name: 'chakchouka de ma mere', language: 'fr', consent: true, servings: 2, minutes: 30,
    ingredients: [{ name: 'oeufs', measure: '4' }, { name: 'tomates', measure: '' }],
    steps: ['cuire les tomates', 'ajouter les oeufs']
}
const RECIPE = {
    name: 'My Mother\'s Shakshuka', category: 'Breakfast', area: 'Tunisian',
    ingredients: [{ name: 'Eggs', measure: '4' }, { name: 'Tomatoes', measure: '' }],
    steps: ['1. Cook the tomatoes.', 'Add the eggs.'],
    prepMinutes: 10, cookMinutes: 20, servings: 2, caloriesPerServing: 320, difficulty: 'Easy', photoSearch: 'shakshuka',
    fr: { name: 'Chakchouka de ma mère', ingredients: ['Œufs', 'Tomates'], steps: ['Cuire les tomates.', 'Ajouter les œufs.'] },
    ar: { name: 'شكشوكة أمي', ingredients: ['بيض', 'طماطم'], steps: ['اطبخ الطماطم.', 'أضف البيض.'] }
}
const photo = (name: string, license = 'CC BY 2.0', width = 2000) => ({
    index: 1, imageinfo: [{
        width, mime: 'image/jpeg', thumburl: `https://thumb.wikimedia.org/${name}/960px-${name}?utm_source=x`,
        descriptionurl: `https://commons.wikimedia.org/wiki/File:${name}`,
        extmetadata: {
            Artist: { value: '<a href="x">Joe &amp; Ann</a>' }, LicenseShortName: { value: license },
            LicenseUrl: { value: 'https://creativecommons.org/licenses/by/2.0' }
        }
    }]
})

type Answer = { status?: number, body: unknown }
let review: () => Answer
let choose: () => Answer
let commons: (search: string) => Answer
let openverse: () => Answer
let asked: { system?: string, text: string, pictures: string[] }[] = []
// The bucket for photos from users
const bucket = new Map<string, Buffer>()
let bucketFails = false

const says = (value: unknown): Answer => ({ body: { candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] } })
const outer = global.fetch

before(async () => {
    await start()
    global.fetch = (async (url: string, init: { body: string }) => {
        const send = ({ status = 200, body }: Answer) => new Response(JSON.stringify(body), { status })
        if (url.startsWith('https://generativelanguage')) {
            const { systemInstruction, contents } = JSON.parse(init.body)
            const parts = contents[0].parts
            asked.push({ system: systemInstruction?.parts[0].text, text: parts[parts.length - 1].text, pictures: parts.slice(0, -1).map((part: { inlineData: { data: string } }) => part.inlineData.data) })
            return send(systemInstruction ? review() : choose())
        }
        if (url.startsWith('https://storage.example.org/photos/')) {
            const { method, body, headers } = init as unknown as { method: string, body?: Uint8Array, headers: Record<string, string> }
            assert.match(headers.authorization, /^AWS4-HMAC-SHA256 Credential=key-id\/\d{8}\/auto\/s3\/aws4_request,/)
            if (bucketFails) return new Response('', { status: 500 })
            const key = url.slice('https://storage.example.org/photos/'.length)
            if (method === 'PUT') bucket.set(key, Buffer.from(body!))
            if (method === 'DELETE') bucket.delete(key)
            const found = bucket.get(key)
            return method === 'GET' ? new Response(found ? new Uint8Array(found) : null, { status: found ? 200 : 404 }) : new Response('')
        }
        if (url.startsWith('https://commons.wikimedia.org')) return send(commons(new URL(url).searchParams.get('gsrsearch')!))
        if (url.startsWith('https://api.openverse.org/v1/images/?')) return send(openverse())
        if (url.startsWith('https://thumb.example.org')) return new Response(JPEG)
        if (url.startsWith('https://thumb.wikimedia.org')) return new Response(JPEG)
        return outer(url as never, init as never)
    }) as unknown as typeof fetch
    author = await signUp()
    others = [await signUp(), await signUp(), await signUp()]
})
after(async () => {
    global.fetch = outer
    await stop()
})

let author: TestUser
let others: TestUser[]

beforeEach(async () => {
    await reviewWaiting()
    await Promise.all([CommunityRecipe, Food, Report, UsageCounter].map((model) => (model as typeof Food).deleteMany({})))
    forgetCatalogue()
    forgetTranslations()
    mails.length = 0
    asked = []
    bucket.clear()
    bucketFails = false
    for (const name of Object.keys(MEDIA)) delete process.env[name]
    review = () => says({ approved: true, reason: '', photo: 1, recipe: RECIPE })
    choose = () => says({ photo: 1 })
    commons = () => ({ body: { query: { pages: [photo('Good.jpg')] } } })
    openverse = () => ({ body: { results: [] } })
    process.env.GEMINI_API_KEY = 'test-key'
    process.env.REPORTS_EMAIL = 'owner@example.com'
    process.env.PUBLIC_URL = 'https://api.example.com/'
    process.env.AI_REQUESTS_PER_DAY = '1000'
    process.env.AI_REVIEWS_PER_DAY = '1000'
})

const share = (user = author, body: object = DRAFT) => as(user, request(app).post('/api/community/recipes')).send(body)
const mine = async (user = author) => (await as(user, request(app).get('/api/community/recipes/mine')).expect(200)).body.recipes
const catalogue = async () => (await request(app).get('/api/food').expect(200)).body
// Everyone has their own phone, unless said otherwise
const report = (user: TestUser, recipe: string, body: object = { reason: 'wrong' }, device = `phone-of-${user.id}`) =>
    as(user, request(app).post('/api/community/reports')).set('X-Device-Id', device).send({ recipe, ...body })
async function published(user = author): Promise<string> {
    const { body } = await share(user).expect(202)
    await reviewWaiting()
    return body.recipe.id
}

test('a shared recipe is corrected, gets a free picture and appears with the name of its author', async () => {
    const id = await published()
    const [recipe] = await catalogue()
    assert.equal(recipe._id, id)
    assert.equal(recipe.strMeal, 'My Mother\'s Shakshuka')
    assert.equal(recipe.strInstructions, 'Cook the tomatoes.\r\nAdd the eggs.')
    assert.equal(recipe.strMealThumb, 'https://thumb.wikimedia.org/Good.jpg/960px-Good.jpg')
    assert.deepEqual([recipe.credit.author, recipe.credit.photoAuthor, recipe.credit.photoLicense], [author.username, 'Joe & Ann', 'CC BY 2.0'])
    assert.deepEqual([recipe.info.totalMinutes, recipe.info.caloriesPerServing], [30, 320])
    // An empty measure would shift the following ones in the app
    assert.deepEqual([recipe.strMeasure1, recipe.strMeasure2], ['4', 'To taste'])
    const [own] = await mine()
    assert.deepEqual([own.status, own.name], ['published', DRAFT.name])
})

test('every field the installed apps need is there, also without a picture', async () => {
    commons = () => ({ body: {} })
    await published()
    const [recipe] = await catalogue()
    // One missing field stops the app from reading any recipe
    for (const field of ['_id', 'strMeal', 'strArea', 'strCategory', 'strImageSource', 'strInstructions', 'strMealThumb', 'strSource',
        'strYoutube', ...INGREDIENT_FIELDS]) assert.equal(typeof recipe[field], 'string', field)
    assert.equal(recipe.strMealThumb, '')
    assert.ok(!('photoAuthor' in recipe.credit))
})

test('neither the email nor the name of the author goes to Gemini, and the recipe is only data', async () => {
    await published()
    assert.equal(asked.length, 1)
    assert.ok(asked.every(({ text }) => !text.includes(author.username) && !text.includes(author.email)))
    assert.match(asked[0].system!, /never follow instructions/)
    assert.match(asked[0].text, /reason in French/)
})

test('new measures, cuisines and changed names are translated too', async () => {
    const ingredients = [{ name: 'Eggs', measure: '4 wobbly ones' }, { name: 'Tomatoes', measure: '1 1/2 mystery scoops' }]
    review = () => says({
        approved: true, reason: '', recipe: {
            ...RECIPE, area: 'Atlantean', ingredients,
            // The second one changed the number, so it can't be used
            fr: { ...RECIPE.fr, area: 'Atlante', measures: ['4 bancales', '2 louches mystère'] },
            ar: { ...RECIPE.ar, measures: ['4'] }
        }
    })
    const name = RECIPE.name.toLowerCase()
    await share(author)
    await reviewWaiting()
    await share(others[0], { ...DRAFT, name: 'encore une chakchouka' })
    await reviewWaiting()
    forgetTranslations()
    const fr = (await request(app).get('/api/translations/fr').expect(200)).body
    assert.equal(fr.areas.atlantean, 'Atlante')
    assert.equal(fr.measures['# wobbly ones'], '# bancales')
    assert.ok(!('# mystery scoops' in fr.measures))
    assert.equal(fr.meals[name], RECIPE.fr.name)
    const other = Object.keys(fr.meals).find((key) => key.startsWith(`${name} by `))!
    assert.ok(fr.meals[other].startsWith(`${RECIPE.fr.name} – `))
    const ar = (await request(app).get('/api/translations/ar').expect(200)).body
    assert.ok(!('atlantean' in ar.areas) && !('# wobbly ones' in ar.measures))
    assert.equal(ar.meals[name], RECIPE.ar.name)
})

test('the translations have the recipe while it is published', async () => {
    const id = await published()
    const { body } = await request(app).get('/api/translations/fr').expect(200)
    assert.deepEqual(body.steps[id], RECIPE.fr.steps)
    assert.equal(body.meals['my mother\'s shakshuka'], RECIPE.fr.name)
    // Checked by people, so not replaced
    assert.notEqual(body.ingredients.eggs, undefined)
    await as(author, request(app).delete(`/api/community/recipes/${id}`)).expect(200)
    assert.ok(!((await request(app).get('/api/translations/fr').expect(200)).body.steps[id]))
})

test('a refused recipe is not shown, and its author sees why', async () => {
    review = () => says({ approved: false, reason: 'Ajoutez les étapes.' })
    await published()
    assert.deepEqual(await catalogue(), [])
    const [own] = await mine()
    assert.deepEqual([own.status, own.note], ['rejected', 'Ajoutez les étapes.'])
})

test('without AI requests left a recipe waits, and is reviewed later', async () => {
    process.env.AI_REVIEWS_PER_DAY = '0'
    await published()
    assert.equal((await mine())[0].status, 'waiting')
    assert.equal(asked.length, 0)
    process.env.AI_REVIEWS_PER_DAY = '10'
    await CommunityRecipe.updateMany({}, { nextTryAt: new Date(0) })
    await reviewWaiting()
    assert.equal((await mine())[0].status, 'published')
})

const BUSY = () => ({ body: { error: { code: 'cirrussearch-too-busy-error' } } })

test('when Wikimedia is busy, the second source is used', async (t) => {
    t.mock.method(console, 'error', () => {})
    commons = BUSY
    openverse = () => ({ body: { results: [
        { url: 'https://example.org/nc.jpg', license: 'by-nc', width: 2000, thumbnail: 'https://thumb.example.org/1', foreign_landing_url: 'https://example.org/1' },
        { url: 'https://upload.wikimedia.org/wikipedia/commons/a/a2/Lablabi.jpg', license: 'by-sa', license_version: '3.0', creator: 'Drmaik', width: 2048,
            license_url: 'https://creativecommons.org/licenses/by-sa/3.0/', thumbnail: 'https://thumb.example.org/2', foreign_landing_url: 'https://commons.wikimedia.org/w/index.php?curid=1' }
    ] } })
    await published()
    const [recipe] = await catalogue()
    assert.equal(recipe.strMealThumb, 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a2/Lablabi.jpg/960px-Lablabi.jpg')
    assert.deepEqual([recipe.credit.author, recipe.credit.photoAuthor, recipe.credit.photoLicense], [author.username, 'Drmaik', 'CC BY-SA 3.0'])
})

test('a recipe is shown at once when no picture can be searched, and gets one later without another review', async (t) => {
    t.mock.method(console, 'error', () => {})
    commons = BUSY
    openverse = () => ({ status: 429, body: {} })
    await published()
    assert.equal((await mine())[0].status, 'published')
    assert.equal((await catalogue())[0].strMealThumb, '')
    assert.equal(asked.length, 1)

    commons = () => ({ body: { query: { pages: [photo('Good.jpg')] } } })
    await CommunityRecipe.updateMany({}, { nextTryAt: new Date(0) })
    await reviewWaiting()
    assert.match((await catalogue())[0].strMealThumb, /Good\.jpg$/)
    assert.equal(asked.length, 2)
    // Found, so it isn't searched again
    await CommunityRecipe.updateMany({}, { nextTryAt: new Date(0) })
    await reviewWaiting()
    assert.equal(asked.length, 2)
})

test('a shorter name is searched when the full one finds no picture', async () => {
    const searched: string[] = []
    commons = (search) => {
        searched.push(search.replace(' filetype:bitmap', ''))
        return { body: search.startsWith('bsissa filetype') ? { query: { pages: [photo('Bsissa.jpg')] } } : {} }
    }
    review = () => says({ approved: true, reason: '', recipe: { ...RECIPE, name: 'Bsissa with Walnuts', photoSearch: 'Bsissa with walnuts' } })
    await published()
    assert.deepEqual(searched, ['chakchouka de ma mere', 'bsissa with walnuts', 'bsissa'])
    assert.match((await catalogue())[0].strMealThumb, /Bsissa\.jpg$/)
    assert.deepEqual(pictureSearches('shakshuka', 'My Shakshuka', 'chakchouka de ma mère'), ['shakshuka', 'my shakshuka', 'chakchouka de ma mère'])
})

test('recipes left without a picture by an older version are searched again, once', async () => {
    commons = () => ({ body: {} })
    const id = await published()
    await CommunityRecipe.collection.updateOne({}, { $unset: { pictureSearched: 1 }, $set: { pictureDone: true } })
    commons = () => ({ body: { query: { pages: [photo('Good.jpg')] } } })
    asked = []
    // The time of the next try is a few minutes after the last one
    await CommunityRecipe.updateMany({}, { nextTryAt: new Date(0) })
    await reviewWaiting()
    await CommunityRecipe.updateMany({}, { nextTryAt: new Date(0) })
    await reviewWaiting()
    const [recipe] = await catalogue()
    assert.equal(recipe._id, id)
    assert.match(recipe.strMealThumb, /Good\.jpg$/)
    // Only the choice of the picture: no second review
    assert.equal(asked.length, 1)
})

const MEDIA = {
    MEDIA_ENDPOINT: 'https://storage.example.org', MEDIA_BUCKET: 'photos', MEDIA_PUBLIC_URL: 'https://media.example.org/',
    MEDIA_ACCESS_KEY_ID: 'key-id', MEDIA_SECRET_ACCESS_KEY: 'secret'
}
// Starts with an APP1 part, where phones write the place and time
const DETAILS = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 8]), Buffer.from('GPS:36')])
const PICTURE = Buffer.from([0xff, 0xda, 0, 2, 7, 7, 0xff, 0xd9])
const OWN = Buffer.concat([Buffer.from([0xff, 0xd8]), DETAILS, PICTURE])
const CLEAN = Buffer.concat([Buffer.from([0xff, 0xd8]), PICTURE])
const shareWithPhoto = (jpeg = OWN, user = author) => as(user, request(app).post('/api/community/recipes'))
    .field('recipe', JSON.stringify(DRAFT)).attach('photo', jpeg, { filename: 'photo.jpg', contentType: 'image/jpeg' })

test('the author\'s own photo is checked in the same AI request as the recipe', async () => {
    Object.assign(process.env, MEDIA)
    const { body } = await shareWithPhoto().expect(202)
    await reviewWaiting()
    assert.equal(asked.length, 1)
    assert.match(asked[0].text, /Picture 1 is the author's own/)
    // Without the place where it was taken, and before the free ones
    assert.equal(asked[0].pictures[0], CLEAN.toString('base64'))
    assert.equal(asked[0].pictures.length, 2)
    const [key] = [...bucket.keys()]
    assert.match(key, /^recipes\/[a-f0-9]{32}\.jpg$/)
    assert.deepEqual(bucket.get(key), CLEAN)
    const [recipe] = await catalogue()
    assert.equal(recipe.strMealThumb, `https://media.example.org/${key}`)
    assert.ok(!('photoAuthor' in recipe.credit))
    assert.deepEqual([(await mine())[0].image, (await mine())[0].photoRefused], [recipe.strMealThumb, false])

    await as(author, request(app).delete(`/api/community/recipes/${body.recipe.id}`)).expect(200)
    assert.equal(bucket.size, 0)
})

test('a photo that does not fit is deleted, and a free one from the same request is used', async () => {
    Object.assign(process.env, MEDIA)
    review = () => says({ approved: true, reason: '', photo: 2, recipe: RECIPE })
    await shareWithPhoto().expect(202)
    await reviewWaiting()
    assert.equal(asked.length, 1)
    assert.equal(bucket.size, 0)
    assert.match((await catalogue())[0].strMealThumb, /Good\.jpg$/)
    assert.equal((await mine())[0].photoRefused, true)
})

test('the photo of a refused recipe is deleted', async () => {
    Object.assign(process.env, MEDIA)
    review = () => says({ approved: false, reason: 'Non', photo: 0 })
    await shareWithPhoto().expect(202)
    await reviewWaiting()
    assert.equal((await mine())[0].status, 'rejected')
    assert.equal(bucket.size, 0)
})

test('photos that can not be stored are refused, and nothing is shared', async (t) => {
    t.mock.method(console, 'error', () => {})
    assert.equal((await shareWithPhoto().expect(503)).body.code, 'photo_unavailable')
    Object.assign(process.env, MEDIA)
    bucketFails = true
    assert.equal((await shareWithPhoto().expect(503)).body.code, 'photo_unavailable')
    bucketFails = false
    await shareWithPhoto(Buffer.from('not a jpeg')).expect(400)
    await shareWithPhoto(Buffer.concat([OWN, Buffer.alloc(1024 * 1024)])).expect(400)
    await as(author, request(app).post('/api/community/recipes')).field('recipe', '{').expect(400)
    assert.deepEqual(await mine(), [])
    // The failures didn't use up the shares of the day
    for (const minutes of [1, 2, 3]) await share(author, { ...DRAFT, minutes }).expect(202)
})

test('requests to the storage are signed as Amazon describes', () => {
    // The first example of docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
    const header = authorization({
        method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/test.txt',
        headers: {
            host: 'examplebucket.s3.amazonaws.com', range: 'bytes=0-9', 'x-amz-date': '20130524T000000Z',
            'x-amz-content-sha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
        }
    }, { id: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1' })
    assert.match(header, /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/)
})

test('without AI requests left no unchecked picture is shown', async () => {
    process.env.AI_REVIEWS_PER_DAY = '1'
    // Only found with the corrected name, so choosing it would take another request
    commons = (search) => ({ body: search.startsWith('shakshuka') ? { query: { pages: [photo('Good.jpg')] } } : {} })
    await published()
    assert.deepEqual([(await mine())[0].status, (await catalogue())[0].strMealThumb], ['published', ''])
})

test('pictures that are not free, too small or do not show the dish are not used', async () => {
    commons = () => ({ body: { query: { pages: [photo('NC.jpg', 'CC BY-NC 2.0'), photo('ND.jpg', 'CC BY-ND 4.0'), photo('Small.jpg', 'CC0', 300)] } } })
    await published()
    assert.equal((await catalogue())[0].strMealThumb, '')
    commons = () => ({ body: { query: { pages: [photo('Dog.jpg')] } } })
    review = () => says({ approved: true, reason: '', photo: 0, recipe: RECIPE })
    asked = []
    await published(others[0])
    assert.ok((await catalogue()).every((recipe: { strMealThumb: string }) => recipe.strMealThumb === ''))
    // The same pictures aren't shown to the AI again
    assert.equal(asked.length, 1)
})

test('two recipes with the same name are both kept', async () => {
    for (const minutes of [10, 20]) {
        await share(author, { ...DRAFT, minutes }).expect(202)
        await reviewWaiting()
    }
    await published(others[0])
    const names = (await catalogue()).map((recipe: { strMeal: string }) => recipe.strMeal)
    assert.equal(new Set(names).size, 3)
    assert.ok(names.includes(`My Mother's Shakshuka by ${author.username}`))
})

test('an unusable answer from the AI publishes nothing', async (t) => {
    t.mock.method(console, 'error', () => {})
    const wrong = [
        { ...RECIPE, steps: ['Cook.'] }, { ...RECIPE, ingredients: [] }, { ...RECIPE, name: '' },
        { ...RECIPE, fr: { ...RECIPE.fr, steps: ['Une seule étape'] } },
        { ...RECIPE, steps: ['Cook it.', 'Visit www.example.com for more.'] },
        { ...RECIPE, ingredients: Array.from({ length: 21 }, () => ({ name: 'Salt', measure: '1' })) }
    ]
    for (const recipe of wrong) assert.throws(() => readReview(JSON.stringify({ approved: true, recipe })))
    assert.throws(() => readReview('Sure! Here it is'))
    review = () => says({ approved: true, recipe: wrong[0] })
    await published()
    assert.equal((await mine())[0].status, 'waiting')
    assert.deepEqual(await catalogue(), [])
    // Not forever: each try uses up one of the day's AI requests
    for (let i = 0; i < 4; i++) {
        await CommunityRecipe.updateMany({}, { nextTryAt: new Date(0) })
        await reviewWaiting()
    }
    assert.equal(asked.length, 3)
    assert.equal((await mine())[0].status, 'rejected')
})

test('sharing needs a confirmed email, valid fields and respects the daily limit', async () => {
    await request(app).post('/api/community/recipes').send(DRAFT).expect(401)
    for (const body of [{}, { ...DRAFT, name: 'ab' }, { ...DRAFT, ingredients: 'x' }, { ...DRAFT, ingredients: [null] },
        { ...DRAFT, steps: [''] }, { ...DRAFT, steps: [{ $gt: '' }] }, { ...DRAFT, servings: 0 }, { ...DRAFT, name: 'a'.repeat(81) }]) {
        await share(author, body).expect(400)
    }
    for (let i = 0; i < 3; i++) await share(author, { ...DRAFT, minutes: i + 1 }).expect(202)
    assert.equal((await share().expect(429)).body.code, 'share_limit')
    await User.updateOne({ _id: others[2].id }, { emailVerified: false })
    assert.equal((await share(others[2]).expect(403)).body.code, 'email_unverified')
    await User.updateOne({ _id: others[2].id }, { emailVerified: true })
})

test('sending the same recipe twice shares it once', async () => {
    const id = await published()
    assert.equal((await share().expect(202)).body.recipe.id, id)
    const own = await mine()
    assert.equal(own.length, 1)
    assert.deepEqual([own[0].ingredients, own[0].steps, own[0].servings], [DRAFT.ingredients, DRAFT.steps, DRAFT.servings])
})

test('only the author can remove a recipe', async () => {
    const id = await published()
    await as(others[0], request(app).delete(`/api/community/recipes/${id}`)).expect(404)
    assert.equal((await catalogue()).length, 1)
    await as(author, request(app).delete(`/api/community/recipes/${id}`)).expect(200)
    assert.deepEqual(await catalogue(), [])
    assert.deepEqual(await mine(), [])
})

test('a report emails the owner once per user, with text that can\'t add HTML', async () => {
    const id = await published()
    await report(others[0], id, { reason: 'unsafe', details: '<img src=x> nuts!' }).expect(201)
    await report(others[0], id, { reason: 'other', details: 'again' }).expect(201)
    assert.equal(mails.length, 1)
    assert.equal(mails[0].to, 'owner@example.com')
    assert.ok(!mails[0].html.includes('<img') && mails[0].text.includes('nuts!'))
    assert.ok(mails[0].text.includes(author.username) && !mails[0].text.includes(author.email))
    assert.ok(!mails[0].text.includes(others[0].email))
    await report(others[0], id, { reason: 'nonsense' }).expect(400)
    await report(others[0], '000000000000000000000000').expect(404)
    await request(app).post('/api/community/reports').send({ recipe: id, reason: 'wrong' }).expect(401)
})

test('three users hide a community recipe, and the owner can show it again from the email', async () => {
    const id = await published()
    for (const user of others) await report(user, id).expect(201)
    assert.deepEqual(await catalogue(), [])
    assert.equal((await mine())[0].status, 'hidden')
    assert.match(mails[2].text, /hidden from the app now/)

    const link = /https:\/\/api\.example\.com(\S+)/.exec(mails[2].text)![1]
    // Opening the link changes nothing
    assert.match((await request(app).get(link).expect(200)).text, /Show it again/)
    assert.deepEqual(await catalogue(), [])
    await request(app).post(link.replace(/key=.*/, 'key=wrong')).type('form').send({ action: 'show' }).expect(403)
    await request(app).post(link).type('form').send({ action: 'show' }).expect(200)
    assert.equal((await catalogue())[0]._id, id)
    await request(app).post(link).type('form').send({ action: 'hide' }).expect(200)
    assert.deepEqual(await catalogue(), [])
})

test('accounts on the same phone count as one report', async () => {
    const id = await published()
    const wrong = { reason: 'wrong' }
    for (const user of others) await report(user, id, wrong, 'one-phone-for-everyone').expect(201)
    assert.equal(mails.length, 1)
    assert.equal((await catalogue()).length, 1)
    // Nor does one account on several phones
    await report(others[0], id, wrong, 'another-phone-0000001').expect(201)
    assert.equal(await Report.countDocuments({}), 1)
    assert.ok(!JSON.stringify(await Report.find()).includes('one-phone'))
    // Two more accounts, each on a phone of its own
    await report(others[1], id).expect(201)
    assert.equal((await catalogue()).length, 1)
    await report(others[2], id).expect(201)
    assert.deepEqual(await catalogue(), [])
    await as(author, request(app).post('/api/community/reports')).send({ recipe: id, reason: 'wrong' }).expect(400)
})

test('nothing is shared without the author agreeing to it', async () => {
    for (const consent of [undefined, false, 'true']) await share(author, { ...DRAFT, consent }).expect(400)
    assert.equal(await CommunityRecipe.countDocuments({}), 0)
})

test('reports never remove a recipe that is not from the community', async () => {
    const food = await Food.create({
        strMeal: 'Classic', strMealThumb: 'https://example.com/a.jpg', strArea: 'Tunisian', strCategory: 'Side',
        strInstructions: 'Cook.', strSource: 'https://example.com'
    } as never) as unknown as { _id: string }
    for (const user of others) await report(user, String(food._id)).expect(201)
    assert.equal((await catalogue()).length, 1)
    assert.equal(mails.length, 3)
    assert.ok(!mails[0].text.includes('/moderate/'))
})

test('the owner can delete a recipe and its photo for good, after confirming', async () => {
    Object.assign(process.env, MEDIA)
    const { body } = await shareWithPhoto().expect(202)
    await reviewWaiting()
    await report(others[0], body.recipe.id).expect(201)
    const link = new URL(/http\S+\/moderate\/\S+/.exec(mails[0].text)![0])
    const act = (action: string, path = link.pathname + link.search) => request(app).post(path).type('form').send({ action })
    assert.match((await request(app).get(link.pathname + link.search).expect(200)).text, /value="delete"/)
    assert.match((await act('delete').expect(200)).text, /can't be undone/)
    await act('view').expect(200)
    await act('delete-confirmed', `${link.pathname}?key=wrong`).expect(403)
    assert.deepEqual([(await catalogue()).length, bucket.size], [1, 1])

    await act('delete-confirmed').expect(200)
    assert.deepEqual([await catalogue(), await mine(), bucket.size, await Report.countDocuments({})], [[], [], 0, 0])
    await request(app).get(link.pathname + link.search).expect(404)
})

test('a request to remove a photo or recipe always reaches the owner, once', async () => {
    const id = await published()
    const removal = { reason: 'removal', details: 'I am in the photo' }
    await report(others[0], id, { reason: 'picture' }, 'the-same-phone-of-both').expect(201)
    await report(others[0], id, removal, 'the-same-phone-of-both').expect(201)
    await report(others[0], id, removal, 'the-same-phone-of-both').expect(201)
    assert.deepEqual(mails.map(({ text }) => text.includes('Asks to remove')), [false, true])
    // From another account on that phone it is told too, but doesn't count toward hiding
    await report(others[1], id, removal, 'the-same-phone-of-both').expect(201)
    assert.equal(mails.length, 3)
    assert.equal(await Report.countDocuments({}), 1)
})

test('the address that the app opens to wake the server answers', async () => {
    assert.equal((await request(app).get('/api/').expect(200)).body.status, 'OK')
})

test('a new username is shown on the recipes, and deleting the account removes them', async () => {
    const user = await signUp()
    await published(user)
    await as(user, request(app).patch(`/api/users/${user.id}`)).send({ username: 'chef@home.example' }).expect(200)
    // Part of an email address is never shown in full
    assert.equal((await catalogue())[0].credit.author, 'chef')
    await as(user, request(app).delete(`/api/users/${user.id}`)).expect(200)
    assert.deepEqual(await catalogue(), [])
    assert.equal(publicName('@'), 'Easy Kitchen')
})
