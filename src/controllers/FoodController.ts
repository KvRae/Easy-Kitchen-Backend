import { RequestHandler } from 'express';
import { Food } from '../models/food';
import { getCatalogue, page } from '../services/catalogue';
import { withNutrition } from '../services/nutrition';
import { sendPrepared } from '../services/prepared';

const MAX_PAGE_SIZE = 100

// A whole number from 1 to max, the fallback when the parameter is missing, or null when it is wrong
function positive(value: unknown, fallback: number, max: number): number | null {
    if (value === undefined) return fallback
    const number = typeof value === 'string' && /^\d{1,9}$/.test(value) ? Number(value) : 0
    return number >= 1 && number <= max ? number : null
}

// get all foods, or one page of them with ?page=1&limit=40
export const getAll: RequestHandler = async (req, res) => {
    const { page: pageParam, limit: limitParam } = req.query
    const number = positive(pageParam, 1, Number.MAX_SAFE_INTEGER)
    const size = positive(limitParam, 40, MAX_PAGE_SIZE)
    if (number === null || size === null) {
        return res.status(400).json({ error: `page starts at 1, and limit is from 1 to ${MAX_PAGE_SIZE}` })
    }
    try {
        const catalogue = await getCatalogue()
        // Without parameters everything is sent, as installed versions of the app expect
        if (pageParam === undefined && limitParam === undefined) return sendPrepared(req, res, catalogue.all)
        res.set('X-Total-Count', String(catalogue.recipes.length))
        return res.type('application/json').status(200).send(page(catalogue, number, size))
    } catch (error) {
        return res.status(400).json({ error })
    }
}

// get food by id
export const getById: RequestHandler = async (req, res) => {
    Food.findById(req.params.id)
        .then(food => res.status(200).json(food && withNutrition(food)))
        .catch(error => res.status(400).json({ error }));
}
// get all vegan foods

export const getAllVegan: RequestHandler = async (req, res) => {
    Food.find({strCategory:"Vegan"})
        .then(foods => res.status(200).json(foods.map(food => withNutrition(food))))
        .catch(error => res.status(400).json({ error }));
}

// get all vegetarian foods

export const getAllVegetarian: RequestHandler = async (req, res) => {
    Food.find({strCategory:"Vegetarian"})
        .then(foods => res.status(200).json(foods.map(food => withNutrition(food))))
        .catch(error => res.status(400).json({ error }));
}
