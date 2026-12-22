import { ErrorRequestHandler, RequestHandler } from 'express'

interface HttpError extends Error {
    statusCode?: number
}

// 404 Not Found Handler
export const notFound: RequestHandler = (req, res, next) => {
    res.status(404)
    next(new Error(`Not Found - ${req.originalUrl}`))
}

// Global Error Handler
// This middleware must be defined AFTER all other routes and middleware
export const errorHandler: ErrorRequestHandler = (error: HttpError, req, res, _next) => {
    try {
        // res.statusCode is 200 unless a handler set it, and an error must never look like success
        const statusCode = error.statusCode || (res.statusCode >= 400 ? res.statusCode : 500)

        // Log error for debugging
        console.error('Error:', {
            status: statusCode,
            message: error.message,
            url: req.originalUrl,
            method: req.method,
            timestamp: new Date().toISOString()
        })

        return res.status(statusCode).json({
            error: {
                message: error.message || 'An error occurred',
                status: statusCode,
                // Add additional details in development
                ...(process.env.NODE_ENV === 'development' ? { stack: error.stack } : {})
            }
        })
    } catch (err) {
        // Fallback error handler if something goes wrong
        console.error('Error Handler Failure:', err)
        return res.status(500).json({
            error: { message: 'An unexpected error occurred', status: 500 }
        })
    }
}
