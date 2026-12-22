const mongoose = require("mongoose");
const { Comment: comment } = require("../models/comment");
const { Recette: recette } = require("../models/recette");
const { User: user } = require("../models/user");


// get all comments
exports.getAll = async (req, res) => {
    res.send({ comments: await comment.find() })
}


//get comment by id
exports.getCommentbyid = (req, res, next) => {
    comment.findOne({ _id: req.params.id })
        .then(comment => res.status(200).json(comment))
        .catch(error => res.status(404).json({ message: "comment not found Check id" }));
}

// add comment
exports.add = async (req, res) => {
    const { text, recetteId } = req.body;

    if (typeof text !== 'string' || text.trim() === '') {
        return res.status(400).json({ error: 'Comment text is required' });
    }
    if (typeof recetteId !== 'string' || !mongoose.Types.ObjectId.isValid(recetteId)) {
        return res.status(400).json({ error: 'Invalid recette ID format' });
    }

    try {
        if (!await recette.exists({ _id: recetteId })) {
            return res.status(404).json({ error: 'Recette not found' });
        }

        // The author is always the signed-in user, whatever the request body says
        const newComment = await comment.create({
            text,
            recette: recetteId,
            user: req.user._id,
            username: req.user.username
        });
        await Promise.all([
            recette.updateOne({ _id: recetteId }, { $push: { comments: newComment._id } }),
            user.updateOne({ _id: req.user._id }, { $push: { comments: newComment._id } })
        ]);

        return res.status(201).send({ message: "success", comment: newComment });
    } catch (error) {
        console.error('Error adding comment:', error);
        return res.status(500).json({ error: 'An error occurred while adding the comment' });
    }
}

//update comment
exports.edit = (req, res, next) => {
    comment.updateOne({ _id: req.params.id}, { text: req.body.text ,
    })
        .then(() => res.json({ message: 'comment modified !' }))
        .catch(error => res.json({ message: "Check id" }));
}

//delete comment
exports.delete = (req, res, next) => {
    comment.deleteOne({ _id: req.params.id })
        .then(() => res.status(200).json({ message: 'comment deleted !' }))
        .catch(error => res.status(400).json({ message: "Check id" }));
}