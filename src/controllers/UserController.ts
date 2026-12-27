import { RequestHandler } from 'express';
import bcrypt from 'bcryptjs';
import { isValidObjectId } from 'mongoose';
import path from 'path';
import { currentUser } from '../middleware/auth';
import { sendImage } from '../middleware/upload';
import { Session } from '../models/session';
import { User, UserDocument } from '../models/user';
import { cancelResets } from '../services/passwordReset';
import * as tokens from '../services/tokens';
import { removeRecipesOf, renameAuthor } from '../services/community';

// get user by id
export const getUserbyid: RequestHandler = async (req, res) => {
    try {
        const { id } = req.params;

        // Validate MongoDB ObjectId
        if (!isValidObjectId(id)) {
            return res.status(400).json({ error: 'Invalid user ID format' });
        }

        const user = await User.findOne({ _id: id }).populate('recettes').populate('comments');

        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        return res.status(200).json({
            message: 'User retrieved successfully',
            data: user
        });
    } catch (error) {
        console.error('Error fetching user by ID:', error);
        res.status(500).json({ error: 'An error occurred while retrieving the user' });
    }
}

// update user
export const updateUser: RequestHandler = async (req, res) => {
    try {
        const { id } = req.params;
        const { username, email, phone } = req.body;

        // Validate MongoDB ObjectId
        if (!isValidObjectId(id)) {
            return res.status(400).json({ error: 'Invalid user ID format' });
        }

        // Only strings are accepted: an object would reach MongoDB as a query operator
        if ([username, email, phone].some((value) => value && typeof value !== 'string')) {
            return res.status(400).json({ error: 'username, email and phone must be text' });
        }

        // Validate at least one field is provided for update
        if (!username && !email && !phone) {
            return res.status(400).json({ error: 'At least one field (username, email, or phone) is required for update' });
        }

        // Validate email format if provided
        if (email) {
            const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
            if (!emailRegex.test(email)) {
                return res.status(400).json({ error: 'Invalid email format' });
            }

            // Check if email already exists (and belongs to different user)
            const existingUser = await User.findOne({ email, _id: { $ne: id } });
            if (existingUser) {
                return res.status(409).json({ error: 'Email already in use by another user' });
            }
        }

        // Validate username format if provided
        if (username && username.trim().length < 3) {
            return res.status(400).json({ error: 'Username must be at least 3 characters long' });
        }

        // Validate phone format if provided
        if (phone && phone.trim().length < 8) {
            return res.status(400).json({ error: 'Phone number must be at least 8 characters long' });
        }

        const updateData: Partial<Pick<UserDocument, 'username' | 'email' | 'phone'>> = {};
        if (username) updateData.username = username.trim();
        if (email) updateData.email = email.trim();
        if (phone) updateData.phone = phone.trim();

        // A new address has to be confirmed again, and codes sent to the old one prove nothing about it
        const changed = updateData.email && updateData.email !== currentUser(req).email;
        if (changed) await cancelResets(id);

        const updatedUser = await User.findByIdAndUpdate(
            id,
            { ...updateData, ...(changed ? { emailVerified: false } : {}) },
            { new: true, runValidators: true }
        ).populate('recettes').populate('comments');

        if (!updatedUser) {
            return res.status(404).json({ error: 'User not found' });
        }

        if (updateData.username) await renameAuthor(updatedUser);

        const token = tokens.issueAccessToken(updatedUser);

        return res.status(200).json({
            message: 'User updated successfully',
            data: updatedUser,
            token: token
        });
    } catch (error) {
        console.error('Error updating user:', error);
        res.status(500).json({ error: 'An error occurred while updating the user' });
    }
}

// delete user
export const deleteUser: RequestHandler = async (req, res) => {
    try {
        const { id } = req.params;

        // Validate MongoDB ObjectId
        if (!isValidObjectId(id)) {
            return res.status(400).json({ error: 'Invalid user ID format' });
        }

        const deletedUser = await User.findByIdAndDelete(id);

        if (!deletedUser) {
            return res.status(404).json({ error: 'User not found' });
        }

        await Session.deleteMany({ user: id });
        await removeRecipesOf(id);

        return res.status(200).json({
            message: 'User deleted successfully',
            data: deletedUser
        });
    } catch (error) {
        console.error('Error deleting user:', error);
        res.status(500).json({ error: 'An error occurred while deleting the user' });
    }
}

// change password
export const changePassword: RequestHandler = async (req, res) => {
    try {
        const { oldPassword, newPassword } = req.body;
        const { id } = req.params;

        // Validate inputs
        if (typeof oldPassword !== 'string' || !oldPassword || !newPassword) {
            return res.status(400).json({ error: 'Old password and new password are required' });
        }

        // Validate MongoDB ObjectId
        if (!isValidObjectId(id)) {
            return res.status(400).json({ error: 'Invalid user ID format' });
        }

        // Validate new password strength
        if (typeof newPassword !== 'string' || newPassword.trim().length < 6) {
            return res.status(400).json({ error: 'New password must be at least 6 characters long' });
        }

        const user = await User.findById(id).select('+password');

        if (!user || !user.password) {
            return res.status(404).json({ error: 'User not found' });
        }

        // Compare old password with stored hash
        const validPassword = await bcrypt.compare(oldPassword, user.password);

        if (!validPassword) {
            return res.status(401).json({ error: 'Incorrect old password' });
        }

        // Hash new password
        const hashedPassword = await bcrypt.hash(newPassword, 10);

        // Signs out every device, then starts a new session for this one
        const updatedUser = await tokens.replacePassword(id, hashedPassword);
        if (!updatedUser) {
            return res.status(404).json({ error: 'User not found' });
        }
        const session = await tokens.createSession(updatedUser);

        console.log('Password changed successfully for user:', id);
        return res.status(200).json({
            message: 'Password changed successfully',
            ...session
        });
    } catch (error) {
        console.error('Error changing password:', error);
        res.status(500).json({ error: 'An error occurred while changing the password' });
    }
}

// upload user image
export const uploadImage: RequestHandler = async (req, res) => {
    try {
        const { userId } = req.params;

        // Validate MongoDB ObjectId
        if (!isValidObjectId(userId)) {
            return res.status(400).json({ error: 'Invalid user ID format' });
        }

        if (!req.file || !req.file.path) {
            return res.status(400).json({ error: 'File not found or file path missing' });
        }

        const fileUrl = path.basename(req.file.path);
        const fullFileUrl = `http://localhost:3000/api/users/image/${userId}/${fileUrl}`;

        const updatedUser = await User.findByIdAndUpdate(
            userId,
            { image: fullFileUrl },
            { new: true }
        ).populate('recettes').populate('comments');

        if (!updatedUser) {
            return res.status(404).json({ error: 'User not found' });
        }

        const token = tokens.issueAccessToken(updatedUser);

        return res.status(200).json({
            message: 'Image uploaded successfully',
            url: fullFileUrl,
            data: updatedUser,
            token: token
        });
    } catch (error) {
        console.error('Error uploading image:', error);
        res.status(500).json({ error: 'An error occurred while uploading the image' });
    }
}

// get user image
export const getImage: RequestHandler = (req, res) => sendImage(res, req.params.userId, req.params.imageName);
