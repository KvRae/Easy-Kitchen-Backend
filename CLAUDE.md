# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

REST API for the Easy Kitchen Android app. Node (>= 18.19), Express 4, Mongoose 5, MongoDB, being migrated from JavaScript to TypeScript (CommonJS output). Source is in `src/`, compiled to `dist/`. `server.js` checks the environment, connects to MongoDB and listens; `app.js` builds the Express app.

## Commands

```bash
npm install
npm run dev      # tsx, auto-reload, runs src/ directly
npm run build    # compile src/ to dist/ (also runs after npm install)
npm run typecheck
npm start        # runs dist/, so build first
npm test         # all tests, against a temporary MongoDB with email stubbed
node --import tsx --test test/sessions.test.js   # one file
```

The first test run downloads a MongoDB binary. There is no linter. Swagger UI is at `/api-docs`.

## Configuration

Copy `.env.example` to `.env`. The server exits at startup without `DATABASE_URL` or `JWT_SECRET`. `GMAIL_USER`/`GMAIL_PASSWORD` for reset emails, `CLIENT_ID` for Google sign-in. `PORT` (3000) and `UPLOAD_DIR` (`./uploads`) are optional, as are `TRUST_PROXY` and `ALLOW_LEGACY_RESET` (see `.env.example`).

Trust `.env.example` over `README.md`: the README lists variable names the code doesn't read (`EMAIL_USER`, `GOOGLE_CLIENT_ID`, ...), endpoints that don't exist, and links to missing documents.

## Architecture

`routes/<resource>.js` (Express router plus `@swagger` JSDoc) -> `controllers/<Resource>Controller.js` (validation, logic and Mongoose calls) -> `models/<resource>.js`. Only tokens and password resets have a service layer (`services/`). Routers are mounted under `/api` in `app.js`; auth routes sit directly on `/api` (`/api/login`, `/api/register`, ...).

- `food` holds the recipe catalogue in TheMealDB format (`strMeal`, `strIngredient1..20`, `strMeasure1..20`). `recette` holds user-created recipes, with likes, comments and images. They are unrelated collections.
- Swagger docs are generated from the JSDoc in `routes/*.js` and `app.js`. Update the block when changing an endpoint.
- Response shapes differ: `food` returns a bare array, while `ingredients` and `categories` return `{message, count, data}` and a 404 when empty. Handler errors are usually `{error: "text"}`, but the global handler in `middleware/error-handler.js` returns `{error: {message, status}}`. The Android app parses these, so don't normalise them without changing the app too.

## Authentication

- Login returns `token` (access JWT, 15 minutes) and `refreshToken` (30 days, single use, renewed by `POST /api/refresh`). Reusing an old refresh token ends the session. Sessions are stored hashed in `models/session.js`; the logic is in `services/tokens.js`.
- `user.tokenVersion` is embedded in access tokens and stored on sessions. Change passwords through `replacePassword`, which bumps it and so signs the user out everywhere.
- Protect routes with `middleware/auth.js`: `requireAuth`, then `requireSelf`, `requireOwner` or `requireAdmin`. Take the acting user from `req.user`, never from the request body. Admins are made by setting `role: 'admin'` in the database.
- `password` is `select: false`; load it with `.select('+password')`. When populating users in a public response, select only public fields.
- Reset flow: `/forgot` returns an opaque token, `/verify` returns a `resetToken`, `/reset` consumes it. Current app versions send only email and password to `/reset`, which works once within 5 minutes of verification unless `ALLOW_LEGACY_RESET=false`.
- Check that body values are strings before using them in a query, or objects become MongoDB operators.
- Uploads go through `imageUpload` in `middleware/upload.js`, placed after the ownership check.

## Gotchas

- Routes must be registered before `errorHandler.notFound` in `app.js`.
- Image URLs are hardcoded to `http://localhost:3000` in models and controllers, so they are wrong in production.
- `services/service.js` and `middleware/multerConf.js` are unused and would fail if loaded (undefined constants, ES module syntax).
- `uploads` is gitignored, but some files in it are tracked.

## Deployment

`render.yaml` describes a Render web service; `swagger.js` gives production as `https://easykitchenbackend.onrender.com`. Render runs `npm install` then `npm start`, so the `postinstall` script has to produce `dist/`. `ci.yml` type-checks, tests and boots the build; `jekyll-gh-pages.yml` publishes the repo to GitHub Pages on push to `main`.
