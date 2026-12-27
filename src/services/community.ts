import { CommunityRecipe, CommunityRecipeDocument, RecipePicture } from '../models/communityRecipe'
import { Food, RecipeCredit } from '../models/food'
import { INGREDIENT_FIELDS } from '../models/ingredientFields'
import { Report } from '../models/report'
import { User, UserDocument } from '../models/user'
import { reserveReview } from './aiUsage'
import { forgetCatalogue } from './catalogue'
import { GeminiError, geminiConfigured } from './gemini'
import { LoadedPicture, PictureSearchError, choosePicture, downloadPictures, loadedJpeg, pictureSearches, searchPictures } from './pictures'
import { ReviewError, reviewRecipe } from './recipeReview'
import { deletePhotos, photoUrl, readPhoto } from './storage'
import { forgetTranslations } from './translations'

// Longer than a review can take. If the server stops during one, it starts again after this.
const REVIEW_TIME = 5 * 60_000
const RETRY_AFTER = 15 * 60_000
const QUOTA_RETRY_AFTER = 60 * 60_000
const MAX_PICTURE_TRIES = 9
const MAX_REVIEW_TRIES = 3
// Each picture makes the AI request bigger
const PICTURES_IN_REVIEW = 4

const later = (ms: number) => new Date(Date.now() + ms)

/** Some people use their email address as username: only the part before the @ is shown to others. */
export const publicName = (username: string) => username.split('@')[0].trim().slice(0, 60) || 'Easy Kitchen'

const source = (author: string) => `${author} (Easy Kitchen community)`

const creditFor = (author: string, picture?: RecipePicture): RecipeCredit => ({
    author,
    // Versions of the app that don't know `author` show these two
    source: source(author),
    license: 'shared by its author',
    ...(picture?.page ? {
        photoAuthor: picture.author,
        photoLicense: picture.license,
        ...(picture.licenseUrl ? { photoLicenseUrl: picture.licenseUrl } : {}),
        photoPage: picture.page
    } : {})
})

const changed = () => {
    forgetCatalogue()
    forgetTranslations()
}

const isDuplicateKey = (error: unknown) => (error as { code?: number }).code === 11000

/** Puts a reviewed recipe in the catalogue. It keeps its id, so doing it twice changes nothing. */
async function addToCatalogue({ _id, author, reviewed, picture }: CommunityRecipeDocument) {
    const user = await User.findById(author)
    if (!user || !reviewed || await Food.exists({ _id })) return
    const { name, category, area, ingredients, steps, info } = reviewed
    const username = publicName(user.username)
    const recipe = {
        _id,
        strCategory: category,
        strArea: area,
        strInstructions: steps.join('\r\n'),
        strMealThumb: picture?.url ?? '',
        strImageSource: picture?.page ?? '',
        strYoutube: '',
        strSource: '',
        info,
        credit: creditFor(username, picture),
        // Every field must be there, even when empty: the app can't read the whole catalogue if one is missing
        ...Object.fromEntries(INGREDIENT_FIELDS.map((field) => [field, ''])),
        ...Object.fromEntries(ingredients.flatMap((item, index) => [
            [`strIngredient${index + 1}`, item.name], [`strMeasure${index + 1}`, item.measure]
        ]))
    }
    // Names are unique in the catalogue
    for (const strMeal of [name, `${name} by ${username}`, `${name} by ${username} (${String(_id).slice(-4)})`]) {
        try {
            await Food.create({ ...recipe, strMeal } as never)
            return
        } catch (error) {
            if (!isDuplicateKey(error)) throw error
        }
    }
    throw new Error('No free name for the recipe')
}

async function publish(shared: CommunityRecipeDocument, from: 'waiting' | 'hidden') {
    await addToCatalogue(shared)
    const published = await CommunityRecipe.findOneAndUpdate({ _id: shared._id, status: from }, { status: 'published' })
    // Deleted by its author in the meantime
    if (!published) await Food.deleteOne({ _id: shared._id })
    changed()
}

export async function hide(id: string): Promise<boolean> {
    if (!await CommunityRecipe.findOneAndUpdate({ _id: id, status: 'published' }, { status: 'hidden' })) return false
    await Food.deleteOne({ _id: id })
    changed()
    return true
}

export async function restore(id: string): Promise<boolean> {
    const shared = await CommunityRecipe.findOne({ _id: id, status: 'hidden' })
    if (!shared) return false
    // Otherwise the next report would hide it again at once
    await Report.deleteMany({ recipe: shared._id })
    await publish(shared, 'hidden')
    return true
}

/** Deletes a recipe and its photo for good. With `author`, only when it is theirs. */
export async function remove(id: string, author?: string): Promise<boolean> {
    const shared = await CommunityRecipe.findOneAndDelete({ _id: id, ...(author ? { author } : {}) })
    if (!shared) return false
    await Food.deleteOne({ _id: shared._id })
    await Report.deleteMany({ recipe: shared._id })
    await deletePhotos(shared.photo)
    changed()
    return true
}

export async function removeRecipesOf(author: string) {
    const shared = await CommunityRecipe.find({ author }).select('photo')
    const ids = shared.map(({ _id }) => _id)
    await Report.deleteMany({ user: author })
    if (!ids.length) return
    await CommunityRecipe.deleteMany({ author })
    await Food.deleteMany({ _id: { $in: ids } })
    await deletePhotos(...shared.map(({ photo }) => photo))
    changed()
}

export async function renameAuthor({ _id, username }: UserDocument) {
    const ids = (await CommunityRecipe.find({ author: _id, status: 'published' }).select('_id')).map((shared) => shared._id)
    if (!ids.length) return
    const author = publicName(username)
    await Food.updateMany({ _id: { $in: ids } }, { $set: { 'credit.author': author, 'credit.source': source(author) } })
    changed()
}

/** Adds a picture to a published recipe. False when there are no AI requests left today. */
async function addPicture({ _id, draft, reviewed, pictureTries }: CommunityRecipeDocument, refused: string[] = []): Promise<boolean> {
    const published = { _id, status: 'published' }
    const { photoSearch, name, ingredients } = reviewed!
    try {
        const candidates = (await searchPictures(pictureSearches(photoSearch, name, draft.name))).filter(({ url }) => !refused.includes(url))
        let picture: RecipePicture | null = null
        if (candidates.length) {
            // Nobody else looks at the picture before it is shown, so none is used without the AI
            if (!await reserveReview()) {
                await CommunityRecipe.updateOne(published, { nextTryAt: later(QUOTA_RETRY_AFTER) })
                return false
            }
            picture = await choosePicture(name, ingredients.map((item) => item.name), candidates)
        }
        const updated = await CommunityRecipe.findOneAndUpdate(published, { pictureSearched: true, ...(picture ? { picture } : {}) }, { new: true })
        if (!updated || !picture) return true
        const food = await Food.findById(_id)
        if (!food?.credit?.author) return true
        await Food.updateOne({ _id }, {
            strMealThumb: picture.url, strImageSource: picture.page, credit: creditFor(food.credit.author, picture)
        })
        changed()
    } catch (error) {
        console.error('Picture search failed:', error instanceof PictureSearchError || error instanceof GeminiError ? error.message : 'unusable answer')
        // The app has its own drawing for recipes without a picture. Waits longer each time: about ten days in all.
        await CommunityRecipe.updateOne(published, {
            nextTryAt: later(RETRY_AFTER * 2 ** (pictureTries + 1)), $inc: { pictureTries: 1 }, pictureSearched: pictureTries + 1 >= MAX_PICTURE_TRIES
        })
    }
    return true
}

/**
 * What the AI can choose from while it reviews the recipe, so that this takes one request: the author's own photo first, then
 * free ones. Not finding any is fine, because more names can be searched once the recipe is corrected.
 */
async function picturesFor({ draft, photo }: CommunityRecipeDocument): Promise<{ own?: LoadedPicture, all: LoadedPicture[] }> {
    const jpeg = photo ? await readPhoto(photo) : null
    const own = photo && jpeg ? loadedJpeg({ url: photoUrl(photo) }, jpeg) : undefined
    const free = await searchPictures(pictureSearches(draft.name)).then(downloadPictures).catch(() => [])
    return { own, all: [...(own ? [own] : []), ...free].slice(0, PICTURES_IN_REVIEW) }
}

/** Takes one recipe as far as it can. False when the rest should wait too. */
async function review(shared: CommunityRecipeDocument): Promise<boolean> {
    if (shared.status === 'published') return addPicture(shared)
    const waiting = { _id: shared._id, status: 'waiting' }
    let refused: string[] = []
    if (!shared.reviewed) {
        if (!await reserveReview()) {
            await CommunityRecipe.updateOne(waiting, { nextTryAt: later(QUOTA_RETRY_AFTER) })
            return false
        }
        try {
            const { own, all } = await picturesFor(shared)
            const result = await reviewRecipe(shared.draft, shared.language, all.map(({ part }) => part), Boolean(own))
            if (!result.approved) {
                await reject(shared, result.note)
                return true
            }
            const chosen = all[result.photo - 1]
            refused = all.filter((item) => item !== chosen).map(({ picture }) => picture.url)
            shared.reviewed = result.recipe
            shared.picture = chosen?.picture
            const dropPhoto = Boolean(shared.photo) && (!own || chosen !== own)
            await CommunityRecipe.updateOne(waiting, {
                reviewed: result.recipe,
                ...(chosen ? { picture: chosen.picture, pictureSearched: true } : {}),
                ...(dropPhoto ? { photoRefused: true, $unset: { photo: 1 } } : {})
            })
            if (dropPhoto) await deletePhotos(shared.photo)
        } catch (error) {
            // Never log the recipe
            console.error('Recipe review failed:', error instanceof Error ? error.message : '')
            const unusable = error instanceof ReviewError
            // Each try costs a request that the chef and the scans could use
            if ((error instanceof GeminiError && error.problem === 'blocked') || (unusable && shared.reviewTries + 1 >= MAX_REVIEW_TRIES)) {
                await reject(shared, '')
                return true
            }
            const quota = error instanceof GeminiError && error.problem === 'quota'
            await CommunityRecipe.updateOne(waiting, {
                nextTryAt: later(quota ? QUOTA_RETRY_AFTER : RETRY_AFTER), $inc: { reviewTries: unusable ? 1 : 0 }
            })
            // An unusable answer is about this recipe only
            return unusable
        }
    }
    await publish(shared, 'waiting')
    return shared.picture ? true : addPicture(shared, refused)
}

async function reject({ _id, photo }: CommunityRecipeDocument, note: string) {
    await CommunityRecipe.updateOne({ _id, status: 'waiting' }, { status: 'rejected', note, $unset: { photo: 1 } })
    await deletePhotos(photo)
}

let running: Promise<void> | undefined

async function reviewAll() {
    if (!geminiConfigured()) return
    try {
        for (;;) {
            const shared = await CommunityRecipe.findOneAndUpdate(
                { $or: [{ status: 'waiting' }, { status: 'published', picture: { $exists: false }, pictureSearched: { $ne: true } }], nextTryAt: { $lte: new Date() } },
                { nextTryAt: later(REVIEW_TIME) },
                { sort: { createdAt: 1 }, new: true }
            )
            if (!shared || !await review(shared)) return
        }
    } catch (error) {
        console.error('Could not review the shared recipes:', error instanceof Error ? error.message : error)
    }
}

/** Reviews the recipes that are waiting and finds missing pictures, oldest first. Never throws. Calls during a run start another one after it. */
export function reviewWaiting(): Promise<void> {
    const run: Promise<void> = (running ?? Promise.resolve()).then(reviewAll).finally(() => {
        if (running === run) running = undefined
    })
    running = run
    return run
}
