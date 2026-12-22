import { RequestHandler } from 'express';
import { isValidObjectId } from 'mongoose';
import path from 'path';
import { currentUser } from '../middleware/auth';
import { sendImage } from '../middleware/upload';
import { INGREDIENT_FIELDS, IngredientFields } from '../models/ingredientFields';
import { DIFFICULTIES, RecetteDocument, Recette } from '../models/recette';
import { User } from '../models/user';

// Recipe endpoints are public: never include contact details of the users who voted
const PUBLIC_USER = 'username image';

// The numbered ingredient and measure fields that have a value in the request body
const pickIngredientFields = (body: IngredientFields): IngredientFields =>
    Object.fromEntries(INGREDIENT_FIELDS.filter((field) => body[field]).map((field) => [field, body[field]]));


// get all recettes
export const getAll: RequestHandler = async (req, res) => {
    try {
        const recettes = await Recette.find().populate("comments").populate("usersLiked", PUBLIC_USER).populate("usersDisliked", PUBLIC_USER);

        if (!recettes || recettes.length === 0) {
            return res.status(404).json({ message: 'No recettes found' });
        }

        return res.status(200).json({
            message: 'Recettes retrieved successfully',
            count: recettes.length,
            data: recettes
        });
    } catch (error) {
        console.error('Error fetching all recettes:', error);
        res.status(500).json({ error: 'An error occurred while retrieving recettes' });
    }
}

// get all bio recettes
export const getAllBio: RequestHandler = async (req, res) => {
    try {
        const recettes = await Recette.find({ isBio: true }).populate("comments").populate("usersLiked", PUBLIC_USER).populate("usersDisliked", PUBLIC_USER);

        if (!recettes || recettes.length === 0) {
            return res.status(404).json({ message: 'No bio recettes found' });
        }

        return res.status(200).json({
            message: 'Bio recettes retrieved successfully',
            count: recettes.length,
            data: recettes
        });
    } catch (error) {
        console.error('Error fetching bio recettes:', error);
        res.status(500).json({ error: 'An error occurred while retrieving bio recettes' });
    }
}

// get recette by id
export const getRecettebyid: RequestHandler = async (req, res) => {
    try {
        const { id } = req.params;

        // Validate MongoDB ObjectId
        if (!isValidObjectId(id)) {
            return res.status(400).json({ error: 'Invalid recette ID format' });
        }

        const recette = await Recette.findOne({ _id: id }).populate("comments").populate("usersLiked", PUBLIC_USER).populate("usersDisliked", PUBLIC_USER);

        if (!recette) {
            return res.status(404).json({ error: 'Recette not found' });
        }

        return res.status(200).json({
            message: 'Recette retrieved successfully',
            data: recette
        });
    } catch (error) {
        console.error('Error fetching recette by ID:', error);
        res.status(500).json({ error: 'An error occurred while retrieving the recette' });
    }
}

// get all comments by recette
export const getCommentsByRecette: RequestHandler = async (req, res) => {
    try {
        const { id } = req.params;

        // Validate MongoDB ObjectId
        if (!isValidObjectId(id)) {
            return res.status(400).json({ error: 'Invalid recette ID format' });
        }

        const recette = await Recette.findOne({ _id: id }).populate("comments");

        if (!recette) {
            return res.status(404).json({ error: 'Recette not found' });
        }

        if (!recette.comments || recette.comments.length === 0) {
            return res.status(404).json({ message: 'No comments found for this recette' });
        }

        return res.status(200).json({
            message: 'Comments retrieved successfully',
            count: recette.comments.length,
            data: recette.comments
        });
    } catch (error) {
        console.error('Error fetching comments by recette:', error);
        res.status(500).json({ error: 'An error occurred while retrieving comments' });
    }
}

// get all recettes by user
export const getRecettesByUser: RequestHandler = async (req, res) => {
    try {
        const { id } = req.params;

        // Validate MongoDB ObjectId
        if (!isValidObjectId(id)) {
            return res.status(400).json({ error: 'Invalid user ID format' });
        }

        const userObj = await User.findOne({ _id: id }).populate("recettes");

        if (!userObj) {
            return res.status(404).json({ error: 'User not found' });
        }

        if (!userObj.recettes || userObj.recettes.length === 0) {
            return res.status(404).json({ message: 'No recettes found for this user' });
        }

        return res.status(200).json({
            message: 'User recettes retrieved successfully',
            count: userObj.recettes.length,
            data: userObj.recettes
        });
    } catch (error) {
        console.error('Error fetching recettes by user:', error);
        res.status(500).json({ error: 'An error occurred while retrieving user recettes' });
    }
}

// like recette
export const likeRecette: RequestHandler = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = String(currentUser(req)._id);

        if (!isValidObjectId(id)) {
            return res.status(400).json({ error: 'Invalid recette ID format' });
        }

        const recetteObj = await Recette.findOne({ _id: id });

        if (!recetteObj) {
            return res.status(404).json({ error: 'Recette not found' });
        }

        const userLiked = recetteObj.usersLiked.includes(userId);
        const userDisliked = recetteObj.usersDisliked.includes(userId);

        if (userLiked) {
            // User already liked - remove like
            await Recette.updateOne(
                { _id: id },
                {
                    $inc: { likes: -1 },
                    $pull: { usersLiked: userId }
                }
            );

            return res.status(200).json({
                message: 'Like removed',
                action: 'like_removed'
            });
        } else {
            // User hasn't liked - add like
            if (userDisliked) {
                // If user previously disliked, remove dislike
                await Recette.updateOne(
                    { _id: id },
                    {
                        $inc: { dislikes: -1 },
                        $pull: { usersDisliked: userId }
                    }
                );
            }

            // Add like
            await Recette.updateOne(
                { _id: id },
                {
                    $inc: { likes: 1 },
                    $push: { usersLiked: userId }
                }
            );

            return res.status(200).json({
                message: userDisliked ? 'Recette liked and dislike removed' : 'Recette liked',
                action: userDisliked ? 'dislike_removed_like_added' : 'like_added'
            });
        }
    } catch (error) {
        console.error('Error liking recette:', error);
        res.status(500).json({ error: 'An error occurred while liking the recette' });
    }
}

// dislike recette
export const dislikeRecette: RequestHandler = async (req, res) => {
    try {
        const { id } = req.params;
        const userId = String(currentUser(req)._id);

        if (!isValidObjectId(id)) {
            return res.status(400).json({ error: 'Invalid recette ID format' });
        }

        const recetteObj = await Recette.findOne({ _id: id });

        if (!recetteObj) {
            return res.status(404).json({ error: 'Recette not found' });
        }

        const userLiked = recetteObj.usersLiked.includes(userId);
        const userDisliked = recetteObj.usersDisliked.includes(userId);

        if (userDisliked) {
            // User already disliked - remove dislike
            await Recette.updateOne(
                { _id: id },
                {
                    $inc: { dislikes: -1 },
                    $pull: { usersDisliked: userId }
                }
            );

            return res.status(200).json({
                message: 'Dislike removed',
                action: 'dislike_removed'
            });
        } else {
            // User hasn't disliked - add dislike
            if (userLiked) {
                // If user previously liked, remove like
                await Recette.updateOne(
                    { _id: id },
                    {
                        $inc: { likes: -1 },
                        $pull: { usersLiked: userId }
                    }
                );
            }

            // Add dislike
            await Recette.updateOne(
                { _id: id },
                {
                    $inc: { dislikes: 1 },
                    $push: { usersDisliked: userId }
                }
            );

            return res.status(200).json({
                message: userLiked ? 'Recette disliked and like removed' : 'Recette disliked',
                action: userLiked ? 'like_removed_dislike_added' : 'dislike_added'
            });
        }
    } catch (error) {
        console.error('Error disliking recette:', error);
        res.status(500).json({ error: 'An error occurred while disliking the recette' });
    }
}

// add recette
export const add: RequestHandler = async (req, res) => {
    try {
        const {
            name, description, image, isBio, duration, person, difficulty
        } = req.body;

        const user = currentUser(req);
        const userId = String(user._id);

        // Validate required fields
        if (!name || !description || !difficulty) {
            return res.status(400).json({
                error: 'Required fields missing: name, description, difficulty'
            });
        }

        // Validate difficulty enum
        if (!DIFFICULTIES.includes(difficulty)) {
            return res.status(400).json({
                error: `Difficulty must be one of: ${DIFFICULTIES.join(', ')}`
            });
        }

        // Create new recette
        const newRecette = new Recette({
            name: name.trim(),
            description: description.trim(),
            image: image || "http://localhost:3000/api/recettes/image/recipe/recipe.png",
            isBio: isBio || false,
            duration: duration || 0,
            person: person || 1,
            difficulty,
            userId,
            username: user.username,
            ...pickIngredientFields(req.body)
        });

        const savedRecette = await newRecette.save();

        // Add recette to user's recettes
        await User.updateOne(
            { _id: userId },
            { $push: { recettes: savedRecette._id } }
        );

        return res.status(201).json({
            message: 'Recette created successfully',
            data: savedRecette
        });
    } catch (error) {
        console.error('Error adding recette:', error);
        res.status(500).json({ error: 'An error occurred while creating the recette' });
    }
}

// update recette
export const edit: RequestHandler = async (req, res) => {
    try {
        const { id } = req.params;
        const {
            name, description, image, isBio, duration, person, difficulty
        } = req.body;

        // Validate MongoDB ObjectId
        if (!isValidObjectId(id)) {
            return res.status(400).json({ error: 'Invalid recette ID format' });
        }

        // Validate difficulty if provided
        if (difficulty && !DIFFICULTIES.includes(difficulty)) {
            return res.status(400).json({
                error: `Difficulty must be one of: ${DIFFICULTIES.join(', ')}`
            });
        }

        const updateData: Partial<RecetteDocument> = pickIngredientFields(req.body);
        if (name) updateData.name = name.trim();
        if (description) updateData.description = description.trim();
        if (image) updateData.image = image;
        if (isBio !== undefined) updateData.isBio = isBio;
        if (duration !== undefined) updateData.duration = duration;
        if (person !== undefined) updateData.person = person;
        if (difficulty) updateData.difficulty = difficulty;

        const updatedRecette = await Recette.findByIdAndUpdate(
            id,
            updateData,
            { new: true, runValidators: true }
        );

        if (!updatedRecette) {
            return res.status(404).json({ error: 'Recette not found' });
        }

        return res.status(200).json({
            message: 'Recette updated successfully',
            data: updatedRecette
        });
    } catch (error) {
        console.error('Error updating recette:', error);
        res.status(500).json({ error: 'An error occurred while updating the recette' });
    }
}

// delete recette
export const remove: RequestHandler = async (req, res) => {
    try {
        const { id } = req.params;

        // Validate MongoDB ObjectId
        if (!isValidObjectId(id)) {
            return res.status(400).json({ error: 'Invalid recette ID format' });
        }

        const deletedRecette = await Recette.findByIdAndDelete(id);

        if (!deletedRecette) {
            return res.status(404).json({ error: 'Recette not found' });
        }

        // Remove recette from user's recettes
        if (deletedRecette.userId) {
            await User.updateOne(
                { _id: deletedRecette.userId },
                { $pull: { recettes: id } }
            );
        }

        return res.status(200).json({
            message: 'Recette deleted successfully',
            data: deletedRecette
        });
    } catch (error) {
        console.error('Error deleting recette:', error);
        res.status(500).json({ error: 'An error occurred while deleting the recette' });
    }
}

// upload image
export const uploadImage: RequestHandler = async (req, res) => {
    try {
        const { recetteId } = req.params;

        // Validate MongoDB ObjectId
        if (!isValidObjectId(recetteId)) {
            return res.status(400).json({ error: 'Invalid recette ID format' });
        }

        if (!req.file || !req.file.path) {
            return res.status(400).json({ error: 'File not found or file path missing' });
        }

        const fileUrl = path.basename(req.file.path);
        const fullFileUrl = `http://localhost:3000/api/recettes/image/${recetteId}/${fileUrl}`;

        const updatedRecette = await Recette.findByIdAndUpdate(
            recetteId,
            { image: fullFileUrl },
            { new: true }
        );

        if (!updatedRecette) {
            return res.status(404).json({ error: 'Recette not found' });
        }

        return res.status(200).json({
            message: 'Image uploaded successfully',
            url: fullFileUrl,
            data: updatedRecette
        });
    } catch (error) {
        console.error('Error uploading image:', error);
        res.status(500).json({ error: 'An error occurred while uploading the image' });
    }
}

// get image
export const getImage: RequestHandler = (req, res) => sendImage(res, req.params.recetteId, req.params.imageName);
