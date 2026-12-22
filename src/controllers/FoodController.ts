import { RequestHandler } from 'express';
import { Food } from '../models/food';

// get all foods
export const getAll: RequestHandler = async (req, res) => {
    Food.find()
        .then(food => res.status(200).json(food))
        .catch(error => res.status(400).json({ error }));
}

// get food by id
export const getById: RequestHandler = async (req, res) => {
    Food.findById(req.params.id)
        .then(food => res.status(200).json(food))
        .catch(error => res.status(400).json({ error }));
}
// get all vegan foods

export const getAllVegan: RequestHandler = async (req, res) => {
    Food.find({strCategory:"Vegan"})
        .then(foods => res.status(200).json(foods))
        .catch(error => res.status(400).json({ error }));
}

// get all vegetarian foods

export const getAllVegetarian: RequestHandler = async (req, res) => {
    Food.find({strCategory:"Vegetarian"})
        .then(foods => res.status(200).json(foods))
        .catch(error => res.status(400).json({ error }));
}
