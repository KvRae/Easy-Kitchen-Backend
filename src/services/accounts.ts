import { User, UserDocument } from '../models/user'

export const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

export const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)

export const ACCOUNT_EXISTS = 'User already exists with this username or email'

// What is wrong with the fields of a new account, or null
export function accountProblem({ username, email, password }: Record<string, unknown>): string | null {
    if (!isText(username) || !isText(email) || !password) {
        return 'All fields are required (username, email, password)'
    }
    if (!isEmail(email)) return 'Invalid email format'
    if (typeof password !== 'string' || password.trim().length < 6) {
        return 'Password must be at least 6 characters long'
    }
    return null
}

export const accountExists = (username: string, email: string) => User.exists({ $or: [{ username }, { email }] })

// Google checked the address of its accounts
export const isVerified = (user: UserDocument) => Boolean(user.emailVerified || user.googleId)

// The user as sent with a new session
export const sessionUser = (user: UserDocument) => ({
    id: user._id,
    username: user.username,
    email: user.email,
    phone: user.phone,
    image: user.image,
    emailVerified: isVerified(user)
})
