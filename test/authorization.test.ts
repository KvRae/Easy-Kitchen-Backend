import { test, before, after } from 'node:test'
import assert from 'node:assert'
import fs from 'fs'
import path from 'path'
import { TestUser, app, request, start, stop, signUp, as } from './helpers'
import { UPLOAD_DIR } from './env'
import { User } from '../src/models/user'
import { Food } from '../src/models/food'
import { Ingredient } from '../src/models/ingredient'
import { Category } from '../src/models/category'

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete'

let owner: TestUser, other: TestUser, recetteId: string, commentId: string
before(async () => {
    await start()
    owner = await signUp()
    other = await signUp()
})
after(stop)

const PNG = Buffer.from('89504e470d0a1a0a', 'hex')
const call = (method: Method, url: string, user?: TestUser | null, body: object = {}) => {
    const req = request(app)[method](url)
    return (user ? as(user, req) : req).send(body)
}

test('the public endpoints used by the app need no token and keep their shape', async () => {
    await Food.collection.insertOne({ strMeal: 'Soup' })
    await Ingredient.create({ strIngredient: 'Salt', strDescription: 'Salty' })
    await Category.create({ strCategory: 'Vegan', strCategoryThumb: 'x' })
    assert.ok(Array.isArray((await call('get', '/api/food').expect(200)).body))
    assert.ok(Array.isArray((await call('get', '/api/ingredients').expect(200)).body.data))
    assert.ok(Array.isArray((await call('get', '/api/categories').expect(200)).body.data))
    await call('get', '/health').expect(200)
})

test('users can only read and change their own account', async () => {
    const url = `/api/users/${owner.id}`
    for (const method of ['get', 'patch', 'put', 'delete'] as const) {
        await call(method, url).expect(401)
        await call(method, url, other, { username: 'hacked' }).expect(403)
    }
    const { body } = await call('get', url, owner).expect(200)
    assert.equal(body.data.password, undefined)
    assert.equal(body.data.tokenVersion, undefined)

    const updated = await call('patch', url, owner, { phone: '12345678', role: 'admin' }).expect(200)
    assert.equal(updated.body.data.phone, '12345678')
    assert.equal(updated.body.data.role, 'user')
    await call('patch', url, owner, { email: { $gt: '' } }).expect(400)
})

test('registration cannot set a role', async () => {
    await call('post', '/api/register', null,
        { username: 'sneaky', email: 'sneaky@example.com', password: 'password', role: 'admin' }).expect(201)
    assert.equal((await User.findOne({ username: 'sneaky' }))!.role, 'user')
})

test('recipes belong to the signed-in user, whatever the body says', async () => {
    const recipe = { name: 'Pie', description: 'Good', difficulty: 'Facile', userId: other.id }
    await call('post', '/api/recettes', null, recipe).expect(401)
    const { body } = await call('post', '/api/recettes', owner, recipe).expect(201)
    recetteId = body.data._id
    assert.equal(body.data.userId, owner.id)

    const url = `/api/recettes/${recetteId}`
    for (const method of ['patch', 'delete'] as const) {
        await call(method, url, null, { name: 'x' }).expect(401)
        await call(method, url, other, { name: 'x' }).expect(403)
    }
    await call('patch', url, owner, { name: 'Better pie' }).expect(200)
})

test('recipes keep their numbered ingredients and measures', async () => {
    const { body } = await call('post', '/api/recettes', owner, {
        name: 'Rice', description: 'Plain', difficulty: 'Facile',
        strIngredient1: 'Rice', strMeasure1: '1 cup', strIngredient20: 'Salt', strIngredient21: 'Ignored'
    }).expect(201)
    assert.equal(body.data.strIngredient20, 'Salt')
    assert.equal(body.data.strIngredient21, undefined)

    const url = `/api/recettes/${body.data._id}`
    const updated = await call('patch', url, owner,
        { strMeasure1: '2 cups', isBio: false, difficulty: 'Moyenne', userId: other.id, likes: 99 }).expect(200)
    const { strIngredient1, strMeasure1, difficulty, userId, likes } = updated.body.data
    assert.deepEqual([strIngredient1, strMeasure1, difficulty, userId, likes],
        ['Rice', '2 cups', 'Moyenne', owner.id, 0])
    await call('patch', url, owner, { difficulty: 'Hard' }).expect(400)
    await call('delete', url, owner).expect(200)
})

test('likes count for the signed-in user', async () => {
    const url = `/api/recettes/${recetteId}`
    await call('post', `${url}/like`, null, { userId: owner.id }).expect(401)
    await call('post', `${url}/like`, other, { userId: owner.id }).expect(200)
    await call('post', `${url}/dislike`, other).expect(200)
    // Public recipe responses must not reveal who the voters are beyond their name
    await User.updateOne({ _id: other.id }, { phone: '99999999' })
    await call('patch', url, owner, { isBio: true }).expect(200)
    for (const path of [url, '/api/recettes', '/api/recettes/bio']) {
        const text = JSON.stringify((await call('get', path).expect(200)).body)
        assert.ok(text.includes(other.id), path)
        for (const secret of ['$2', other.email, '99999999']) assert.ok(!text.includes(secret), path)
    }
})

test('comments are attributed to and editable by their author only', async () => {
    const data = { text: 'Nice', recetteId, userId: owner.id, username: owner.username }
    await call('post', '/api/comments', null, data).expect(401)
    const { body } = await call('post', '/api/comments', other, data).expect(201)
    commentId = body.comment._id
    assert.equal(body.comment.username, other.username)
    assert.equal(body.comment.user, other.id)
    for (const method of ['patch', 'delete'] as const) {
        await call(method, `/api/comments/${commentId}`, null, { text: 'x' }).expect(401)
        await call(method, `/api/comments/${commentId}`, owner, { text: 'x' }).expect(403)
    }
    await call('patch', `/api/comments/${commentId}`, other, { text: 'Nicer' }).expect(200)
    await call('delete', `/api/comments/${commentId}`, other).expect(200)
})

test('only admins can change ingredients', async () => {
    const item = { strIngredient: 'Pepper', strDescription: 'Hot' }
    await call('post', '/api/ingredients', null, item).expect(401)
    await call('post', '/api/ingredients', owner, item).expect(403)
    await call('patch', '/api/ingredients/x', owner, item).expect(403)
    await call('delete', '/api/ingredients/x', owner, item).expect(403)
    await User.updateOne({ _id: other.id }, { role: 'admin' })
    await call('post', '/api/ingredients', other, item).expect(201)
})

test('uploads need ownership, accept only images and are served back', async () => {
    const upload = (user: TestUser, url: string, name: string, contentType: string) =>
        as(user, request(app).put(url)).attach('file', PNG, { filename: name, contentType })
    const url = `/api/recettes/upload/${recetteId}`
    await request(app).put(url).expect(401)
    await upload(await signUp(), url, 'a.png', 'image/png').expect(403)
    await upload(owner, url, 'a.html', 'text/html').expect(400)
    await upload(owner, '/api/recettes/upload/..%2Fevil', 'a.png', 'image/png').expect(400)
    assert.ok(!fs.existsSync(path.join(UPLOAD_DIR, '..', 'evil')))

    const { body } = await upload(owner, url, 'page.html', 'image/png').expect(200)
    assert.match(body.url, /\.png$/)
    await request(app).get(new URL(body.url).pathname).expect(200).expect('Content-Type', /png/)

    const avatar = `/api/users/upload/${owner.id}`
    await upload(other, avatar, 'a.png', 'image/png').expect(403)
    const saved = await upload(owner, avatar, 'a.png', 'image/png').expect(200)
    await request(app).get(new URL(saved.body.url).pathname).expect(200)
})

test('image URLs cannot leave the upload folder', async () => {
    const secret = path.join(UPLOAD_DIR, 'secret.txt')
    fs.writeFileSync(secret, 'secret')
    for (const url of ['..%2F/secret.txt', '%2E%2E/secret.txt', `${recetteId}/..%2Fsecret.txt`, `${recetteId}/.env`]) {
        for (const kind of ['recettes', 'users']) {
            const res = await request(app).get(`/api/${kind}/image/${url}`)
            assert.ok([400, 401, 404].includes(res.status), `${kind} ${url}: ${res.status}`)
            assert.ok(!(res.text || '').includes('secret\n') && res.text !== 'secret')
        }
    }
    await request(app).get(`/api/recettes/image/${recetteId}/missing.png`).expect(404)
})
