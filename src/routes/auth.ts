import { Router } from 'express';
import { authLimiter, loginLimiter, resetLimiter } from '../middleware/rate-limits';
import * as AuthController from '../controllers/AuthController';
import * as EmailController from '../controllers/EmailController';
import { requireAuth } from '../middleware/auth';

const router = Router();

const limit = authLimiter()

/**
 * @swagger
 * tags:
 *   name: Authentication
 *   description: User authentication and password management
 */

/**
 * @swagger
 * /api/register:
 *   post:
 *     summary: Register a new user (app versions before 1.2)
 *     description: Answers 426 from the day in LEGACY_APPS_UNTIL. Newer versions use /api/signup.
 *     tags: [Authentication]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - username
 *               - email
 *               - password
 *             properties:
 *               username:
 *                 type: string
 *               email:
 *                 type: string
 *                 format: email
 *               password:
 *                 type: string
 *                 format: password
 *               phone:
 *                 type: string
 *     responses:
 *       201:
 *         description: User registered successfully
 *       400:
 *         description: Bad request
 *       409:
 *         description: User already exists
 */
router.post('/register', limit, AuthController.register)

/**
 * @swagger
 * /api/signup:
 *   post:
 *     summary: Start creating an account
 *     description: Sends a code to the email. The account is created by /api/signup/confirm. Call it again to send a new code.
 *     tags: [Authentication]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [username, email, password]
 *             properties:
 *               username: { type: string }
 *               email: { type: string, format: email }
 *               password: { type: string, format: password, minLength: 6 }
 *     responses:
 *       200:
 *         description: "{ message, email, token }. Send the token back with the code"
 *       400:
 *         description: Invalid details
 *       409:
 *         description: The username or email is taken. code is account_exists
 *       429:
 *         description: Too many codes requested. code is too_many
 *       502:
 *         description: The email could not be sent. code is email_failed
 */
router.post('/signup', limit, EmailController.signUp)

/**
 * @swagger
 * /api/signup/confirm:
 *   post:
 *     summary: Create the account with the code from the email, and sign in
 *     tags: [Authentication]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token, code]
 *             properties:
 *               token: { type: string }
 *               code: { type: string }
 *     responses:
 *       201:
 *         description: "{ message, user, token, refreshToken, expiresIn }"
 *       403:
 *         description: Wrong code. code is wrong_code
 *       409:
 *         description: The username or email was taken in the meantime
 *       410:
 *         description: The code expired or was tried too often. code is expired
 */
router.post('/signup/confirm', limit, EmailController.confirmSignUp)

/**
 * @swagger
 * /api/email/code:
 *   post:
 *     summary: Send a code to confirm the email of the signed-in account
 *     tags: [Authentication]
 *     responses:
 *       200:
 *         description: "{ message, email, token }"
 *       409:
 *         description: Already confirmed. code is already_verified
 *       429:
 *         description: Too many codes requested
 */
router.post('/email/code', limit, requireAuth, EmailController.sendEmailCode)

/**
 * @swagger
 * /api/email/confirm:
 *   post:
 *     summary: Confirm the email of the signed-in account
 *     tags: [Authentication]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token, code]
 *             properties:
 *               token: { type: string }
 *               code: { type: string }
 *     responses:
 *       200:
 *         description: "{ message, user }"
 *       403:
 *         description: Wrong code
 *       410:
 *         description: The code expired or was tried too often
 */
router.post('/email/confirm', limit, requireAuth, EmailController.confirmEmail)

/**
 * @swagger
 * /api/login:
 *   post:
 *     summary: Login user
 *     tags: [Authentication]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *               - password
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *               password:
 *                 type: string
 *                 format: password
 *     responses:
 *       200:
 *         description: Login successful
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 token:
 *                   type: string
 *                 user:
 *                   $ref: '#/components/schemas/User'
 *       401:
 *         description: Invalid credentials
 */
router.post('/login', limit, loginLimiter(), AuthController.login)

/**
 * @swagger
 * /api/forgot:
 *   post:
 *     summary: Request password reset
 *     tags: [Authentication]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *     responses:
 *       200:
 *         description: Reset code sent to email
 *       404:
 *         description: User not found
 */
router.post('/forgot', limit, AuthController.forgotPassword)

/**
 * @swagger
 * /api/verify:
 *   post:
 *     summary: Verify password reset code
 *     tags: [Authentication]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *               - code
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *               code:
 *                 type: string
 *     responses:
 *       200:
 *         description: Code verified successfully
 *       400:
 *         description: Invalid or expired code
 */
router.post('/verify', limit, AuthController.verifyResetCode)

/**
 * @swagger
 * /api/reset:
 *   post:
 *     summary: Reset password
 *     tags: [Authentication]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - password
 *             properties:
 *               resetToken:
 *                 type: string
 *                 description: Returned by /api/verify, works once within 5 minutes
 *               email:
 *                 type: string
 *                 format: email
 *                 description: For app versions without resetToken support, accepted after a verified code
 *               password:
 *                 type: string
 *                 format: password
 *     responses:
 *       200:
 *         description: Password reset successful, every device is signed out
 *       400:
 *         description: Invalid request
 *       403:
 *         description: No verified reset code
 */
router.post('/reset', limit, resetLimiter(), AuthController.resetPassword)

/**
 * @swagger
 * /api/auth/google:
 *   post:
 *     summary: Log in with Google
 *     description: Creates the account on the first sign-in. Accounts are matched by Google's permanent id, not by email.
 *     tags: [Authentication]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [idToken]
 *             properties:
 *               idToken:
 *                 type: string
 *                 description: Google ID token issued for the web client id in CLIENT_ID
 *     responses:
 *       200:
 *         description: "{ message, user, token, refreshToken, expiresIn }"
 *       400:
 *         description: idToken is missing
 *       401:
 *         description: Invalid or expired token
 *       409:
 *         description: The email belongs to an account with a password. code is email_in_use
*/
router.post('/auth/google', limit, AuthController.loginWithGoogle)

/**
 * @swagger
 * /api/refresh:
 *   post:
 *     summary: Exchange a refresh token for a new access token and refresh token
 *     description: Each refresh token works once. Reusing an old one ends the session.
 *     tags: [Authentication]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [refreshToken]
 *             properties:
 *               refreshToken:
 *                 type: string
 *     responses:
 *       200:
 *         description: New token, refreshToken and expiresIn (seconds)
 *       401:
 *         description: Session expired or revoked
 */
router.post('/refresh', limit, AuthController.refresh)

/**
 * @swagger
 * /api/logout:
 *   post:
 *     summary: End the session of a refresh token
 *     tags: [Authentication]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               refreshToken:
 *                 type: string
 *     responses:
 *       200:
 *         description: Logged out
 */
router.post('/logout', AuthController.logout)

export default router;
