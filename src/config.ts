// Read when used, so tests can set the environment first
export function requiredEnv(name: string): string {
    const value = process.env[name]
    if (!value) throw new Error(`${name} is not configured`)
    return value
}

export const jwtSecret = () => requiredEnv('JWT_SECRET')
