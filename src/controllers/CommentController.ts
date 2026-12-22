import { RequestHandler } from 'express';
import { isValidObjectId } from 'mongoose';
import { currentUser } from '../middleware/auth';
import { Comment } from '../models/comment';
import { Recette } from '../models/recette';
import { User } from '../models/user';


// get all comments
export const getAll: RequestHandler = async (req, res) => {
    res.send({ comments: await Comment.find() })
}


// add comment
export const add: RequestHandler = async (req, res) => {
    const { text, recetteId } = req.body;
    const author = currentUser(req);

    if (typeof text !== 'string' || text.trim() === '') {
        return res.status(400).json({ error: 'Comment text is required' });
    }
    if (typeof recetteId !== 'string' || !isValidObjectId(recetteId)) {
        return res.status(400).json({ error: 'Invalid recette ID format' });
    }

    try {
        if (!await Recette.exists({ _id: recetteId })) {
            return res.status(404).json({ error: 'Recette not found' });
        }

        // The author is always the signed-in user, whatever the request body says
        const newComment = await Comment.create({
            text,
            recette: recetteId,
            user: author._id,
            username: author.username
        });
        await Promise.all([
            Recette.updateOne({ _id: recetteId }, { $push: { comments: newComment._id } }),
            User.updateOne({ _id: author._id }, { $push: { comments: newComment._id } })
        ]);

        return res.status(201).send({ message: "success", comment: newComment });
    } catch (error) {
        console.error('Error adding comment:', error);
        return res.status(500).json({ error: 'An error occurred while adding the comment' });
    }
}

//update comment
export const edit: RequestHandler = (req, res) => {
    Comment.updateOne({ _id: req.params.id}, { text: req.body.text ,
    })
        .then(() => res.json({ message: 'comment modified !' }))
        .catch(() => res.json({ message: "Check id" }));
}

//delete comment
export const remove: RequestHandler = (req, res) => {
    Comment.deleteOne({ _id: req.params.id })
        .then(() => res.status(200).json({ message: 'comment deleted !' }))
        .catch(() => res.status(400).json({ message: "Check id" }));
}
