import bcrypt from 'bcryptjs'
import { RequestHandler } from 'express'
import { OAuth2Client, TokenPayload } from 'google-auth-library'
import nodemailer, { SendMailOptions } from 'nodemailer'
import { User, UserDocument } from '../models/user'
import * as passwordReset from '../services/passwordReset'
import * as tokens from '../services/tokens'

const CLIENT_ID = process.env.CLIENT_ID;
const client = new OAuth2Client(CLIENT_ID);

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

// Compared against when the account does not exist, so both cases take the same time
const DUMMY_HASH = bcrypt.hashSync(tokens.randomToken(), 10)


export const register: RequestHandler = async (req, res) => {
    const { username, email, password, phone } = req.body;

    // Validate required fields
    if (!isText(username) || !isText(email) || !password) {
        return res.status(400).json({ error: 'All fields are required (username, email, password)' });
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
        return res.status(400).json({ error: 'Invalid email format' });
    }

    // Validate password strength - minimum 6 characters
    if (typeof password !== 'string' || password.trim().length < 6) {
        return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }

    // Validate phone only if provided (allow optional)
    let normalizedPhone: string | undefined;
    if (phone !== undefined && phone !== null && String(phone).trim() !== '') {
        normalizedPhone = String(phone).trim();
        if (normalizedPhone.length < 8) {
            return res.status(400).json({ error: 'Phone number must be at least 8 characters if provided' });
        }
    }

    try {
        // Check if username or email already exists in the database
        const existingUser = await User.findOne({ $or: [{ username }, { email }] });
        if (existingUser) {
            return res.status(400).json({ error: 'User already exists with this username or email' });
        }

        // If phone is provided, ensure it is unique
        if (normalizedPhone) {
            const phoneOwner = await User.findOne({ phone: normalizedPhone });
            if (phoneOwner) {
                return res.status(400).json({ error: 'Phone number already in use' });
            }
        }

        // Hash the password
        const hashedPass = await bcrypt.hash(password, 10);

        // Create the new user (phone is optional, not auto-generated)
        const user = new User({
            username,
            email,
            password: hashedPass,
            ...(normalizedPhone ? { phone: normalizedPhone } : {})
        });

        // Save the user to the database
        const newUser = await user.save();

        // Don't send sensitive data like the hashed password
        return res.status(201).json({
            message: 'Account created successfully',
            user: {
                id: newUser._id,
                username: newUser.username,
                email: newUser.email,
                phone: newUser.phone,
            }
        });
    } catch (err) {
        if ((err as { code?: number }).code === 11000) {
            return res.status(400).json({ error: 'User already exists with this username or email' });
        }
        console.error('Error in register:', err);
        res.status(500).json({ error: 'An error occurred while creating the user' });
    }
};




export const login: RequestHandler = async (req, res) => {
    const { username, email, password } = req.body;

    // Validate that at least one login field is provided
    // Only strings are accepted: an object would reach MongoDB as a query operator
    if (!isText(password)) {
        return res.status(400).json({ error: 'Password is required' });
    }

    if (!isText(username) && !isText(email)) {
        return res.status(400).json({ error: 'Username or email is required' });
    }

    try {
        // Build login field - prefer email if provided
        const loginField = isText(email) ? { email } : { username };

        const user = await User.findOne(loginField).select('+password');
        const valid = await bcrypt.compare(password, user?.password ?? DUMMY_HASH);
        if (!user || !valid) {
            return res.status(401).json({ error: 'Incorrect username or email, or password' });
        }

        const session = await tokens.createSession(user);

        return res.status(200).json({
            message: 'Login successful',
            user: {
                id: user._id,
                username: user.username,
                email: user.email,
                phone: user.phone,
                image: user.image
            },
            ...session
        });
    } catch (error) {
        console.error('Error in login:', error);
        return res.status(500).json({ error: 'Internal server error' });
    }
};


export const refresh: RequestHandler = async (req, res) => {
    try {
        const session = await tokens.rotateSession(req.body.refreshToken);
        if (!session) {
            return res.status(401).json({ error: 'Session expired. Please sign in again.' });
        }
        return res.status(200).json({ message: 'Token refreshed', ...session });
    } catch (error) {
        console.error('Error refreshing token:', error);
        return res.status(500).json({ error: 'Internal server error' });
    }
};

export const logout: RequestHandler = async (req, res) => {
    try {
        await tokens.endSession(req.body.refreshToken);
        return res.status(200).json({ message: 'User logged out successfully' });
    } catch (error) {
        console.error('Error in logout:', error);
        return res.status(500).json({ error: 'Internal server error' });
    }
}

const isDuplicateKey = (error: unknown) => (error as { code?: number }).code === 11000

// Returns null when the email belongs to an account that isn't linked to this Google account. It is not
// linked automatically: registration doesn't verify emails, so someone else may have set its password.
async function findOrCreateGoogleUser(googleId: string, email: string, name?: string): Promise<UserDocument | null> {
    for (let attempt = 0; ; attempt++) {
        const known = await User.findOne({ googleId });
        if (known) return known;
        const sameEmail = await User.findOne({ email });
        // It may have been created for this Google account since the check above
        if (sameEmail) return sameEmail.googleId === googleId ? sameEmail : null;

        // Display names are not unique, usernames are
        const baseName = name || email.split('@')[0];
        const nameTaken = await User.exists({ username: baseName });
        try {
            const user = await new User({
                username: nameTaken ? `${baseName}-${tokens.randomToken().slice(0, 6)}` : baseName,
                email,
                googleId,
                password: await bcrypt.hash(tokens.randomToken(), 10) // Unknown to anyone; can be set through a reset
            }).save();
            console.log('New user created via Google auth:', user.id);
            return user;
        } catch (error) {
            // Two first sign-ins at once: the other one created the account, so look again
            if (!isDuplicateKey(error) || attempt > 1) throw error;
        }
    }
}

export const loginWithGoogle: RequestHandler = async (req, res) => {
    const { idToken } = req.body;

    // Validate input
    if (!isText(idToken)) {
        return res.status(400).json({ error: 'idToken is required' });
    }

    // Without an audience the library would accept a token issued to any other app
    if (!CLIENT_ID) {
        console.error('CLIENT_ID is not configured');
        return res.status(500).json({ error: 'Server configuration error' });
    }

    try {
        // Verify the token with Google
        let payload: TokenPayload | undefined;
        try {
            const ticket = await client.verifyIdToken({ idToken, audience: CLIENT_ID });
            payload = ticket.getPayload();
        } catch (error) {
            console.error('Google idToken rejected:', error instanceof Error ? error.message : error);
        }
        if (!payload || !payload.sub || !payload.email || !payload.email_verified) {
            return res.status(401).json({ error: 'Invalid or expired token' });
        }

        const user = await findOrCreateGoogleUser(payload.sub, payload.email, payload.name);
        if (!user) {
            return res.status(409).json({
                error: 'An account with this email already exists. Log in with its password.',
                code: 'email_in_use'
            });
        }

        const session = await tokens.createSession(user);

        return res.status(200).json({
            message: 'Google authentication successful',
            user: {
                id: user._id,
                username: user.username,
                email: user.email,
                image: user.image,
                phone: user.phone
            },
            ...session
        });
    } catch (error) {
        console.error('Error verifying Google idToken:', error);
        return res.status(500).json({ error: 'Internal server error during Google authentication' });
    }
};

export const forgotPassword: RequestHandler = async (req, res) => {
    const { email } = req.body;

    // Validate email input
    if (!isText(email)) {
        return res.status(400).json({ error: 'Email is required' });
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
        return res.status(400).json({ error: 'Invalid email format' });
    }

    try {
        const user = await User.findOne({ email });

        if (!user) {
            return res.status(404).json({ error: 'User with this email does not exist' });
        }

        // Generate reset code
        const reset = await passwordReset.createReset(user);
        if (!reset) {
            return res.status(429).json({ error: 'Too many reset requests. Please try again later.' });
        }

        // Send reset code via email
        const success = await sendEmail({
            from: process.env.GMAIL_USER,
            to: { name: '', address: user.email },
            subject: "Easy Kitchen - Password Reset Code",
            html:
                `<!DOCTYPE html>
                <html lang="">
                <head>
                  <title>Email Template</title>
                  <style type="text/css">
                    @import url('https://fonts.googleapis.com/css?family=Open+Sans:300,400,600,700');
                  </style>
                </head>
                <body style="margin: 0; padding: 0; background-color: #fafbfc;">
                  <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px;">
                    <tr>
                      <td align="center" bgcolor="#fafbfc" style="padding: 20px;">
                        <img src="" width="125" style="display: block; padding: 25px;"  alt=""/>
                      </td>
                    </tr>
                    <tr>
                      <td bgcolor="#fff" style="padding: 20px;">
                        <table border="0" cellpadding="0" cellspacing="0" width="100%">
                          <tr>
                            <td style="font-family: 'Open Sans', sans-serif; font-size: 16px; text-align: center; padding: 10px 25px;">
                              <span>Hello, ${escapeHtml(user.username)}</span>
                            </td>
                          </tr>
                          <tr>
                            <td style="font-family: 'Open Sans', sans-serif; font-size: 16px; text-align: center; padding: 10px 25px;">
                              Please use the verification code below on the Easy Kitchen app:
                            </td>
                          </tr>
                          <tr>
                            <td bgcolor="#20c997" style="font-family: 'Open Sans', sans-serif; font-size: 24px; font-weight: bold; text-align: center; padding: 10px 25px;">
                              ${reset.code}
                            </td>
                          </tr>
                          <tr>
                            <td style="font-family: 'Open Sans', sans-serif; font-size: 16px; text-align: center; padding: 10px 25px;">
                              If you didn't request this, you can ignore this email or let us know.
                            </td>
                          </tr>
                          <tr>
                            <td style="font-family: 'Open Sans', sans-serif; font-size: 16px; text-align: center; padding: 10px 25px;">
                              Thanks! <br />Easy Kitchen Team.
                            </td>
                          </tr>
                        </table>
                      </td>
                    </tr>
                  </table>
                </body>
                </html>
                `
        });

        if (success) {
            console.log('Reset code sent to user:', user.id);
            return res.status(200).json({
                message: 'Password reset code has been sent to your email',
                email: email,
                token: reset.requestToken
            });
        } else {
            await passwordReset.cancelReset(reset.id);
            return res.status(500).json({
                error: 'Failed to send reset code. Please try again later.'
            });
        }
    } catch (error) {
        console.error('Error in forgotPassword:', error);
        return res.status(500).json({
            error: 'An error occurred while processing your request'
        });
    }
};

export const verifyResetCode: RequestHandler = async (req, res) => {
    const { resetCode, token } = req.body;

    if (!resetCode || !isText(token)) {
        return res.status(400).json({ error: 'Reset code and token are required' });
    }

    try {
        const result = await passwordReset.verifyCode(token, String(resetCode).trim());
        if (result.status === 'verified') {
            return res.status(200).json({
                message: 'Reset code verified successfully',
                verified: true,
                resetToken: result.resetToken
            });
        }
        if (result.status === 'wrong_code') {
            return res.status(403).json({ error: 'Invalid reset code', verified: false });
        }
        return res.status(401).json({ error: 'Invalid or expired token', verified: false });
    } catch (error) {
        console.error('Error verifying reset code:', error);
        return res.status(500).json({ error: 'An error occurred while verifying the code' });
    }
}

// App versions that predate resetToken send only the email and the new password. They keep working
// for a few minutes after the code was verified. Set ALLOW_LEGACY_RESET=false to require the token.
const legacyResetAllowed = () => process.env.ALLOW_LEGACY_RESET !== 'false';

export const resetPassword: RequestHandler = async (req, res) => {
    const { email, password, resetToken } = req.body;

    if (!isText(resetToken) && !isText(email)) {
        return res.status(400).json({ error: 'Email and password are required' });
    }

    if (typeof password !== 'string' || password.trim().length < 6) {
        return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }

    try {
        let userId = null;
        if (isText(resetToken)) {
            userId = await passwordReset.consumeByToken(resetToken);
        } else if (legacyResetAllowed()) {
            const owner = await User.findOne({ email });
            if (owner) userId = await passwordReset.consumeByUser(owner._id);
        }
        if (!userId) {
            return res.status(403).json({ error: 'Please verify a reset code before setting a new password' });
        }

        const user = await tokens.replacePassword(userId, await bcrypt.hash(password, 10));
        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        console.log('Password reset successful for user:', user.id);
        return res.status(200).json({
            message: 'Password reset successful',
            email: user.email
        });
    } catch (error) {
        console.error('Error resetting password:', error);
        return res.status(500).json({ error: 'An error occurred while resetting password' });
    }
}

async function sendEmail(mailOptions: SendMailOptions): Promise<boolean> {
    try {
        if (!process.env.GMAIL_USER || !process.env.GMAIL_PASSWORD) {
            console.error('Gmail credentials are not configured in environment variables');
            return false;
        }

        const transporter = nodemailer.createTransport({
            host: 'smtp.gmail.com',
            port: 587,
            secure: false,
            requireTLS: true,
            auth: {
                user: process.env.GMAIL_USER,
                pass: process.env.GMAIL_PASSWORD,
            },
            connectionTimeout: 10000,
            greetingTimeout: 10000,
            socketTimeout: 10000
        });

        const info = await transporter.sendMail(mailOptions);
        console.log('Email sent successfully:', info.response);
        return true;
    } catch (error) {
        console.error('Error sending email:', error instanceof Error ? error.message : error);
        console.error('Full error:', error);
        return false;
    }
}
