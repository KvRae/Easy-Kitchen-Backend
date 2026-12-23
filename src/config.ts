// Read when used, so tests can set the environment first
export function requiredEnv(name: string): string {
    const value = process.env[name]
    if (!value) throw new Error(`${name} is not configured`)
    return value
}

export const jwtSecret = () => requiredEnv('JWT_SECRET')

// A whole number from the environment, or the fallback when it is missing or invalid
export function setting(name: string, fallback: number): number {
    const value = Number(process.env[name])
    return process.env[name] && Number.isInteger(value) && value >= 0 ? value : fallback
}

// App versions before 1.2 can't confirm an email or send an account with AI requests.
// Until this day they can still create accounts and use the AI, with a lower limit.
export const legacyAppsAllowed = () => new Date() < new Date(process.env.LEGACY_APPS_UNTIL || '2027-01-31')
