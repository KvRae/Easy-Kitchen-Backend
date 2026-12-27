# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

REST API for the Easy Kitchen Android app. Node (>= 18.19), Express 4, Mongoose 5, MongoDB, strict TypeScript compiled to CommonJS. Source is in `src/`, compiled to `dist/`. `server.ts` checks the environment, connects to MongoDB and listens; `app.ts` builds the Express app.

## Commands

```bash
npm install
npm run dev      # tsx, auto-reload, runs src/ directly
npm run build    # compile src/ to dist/ (also runs after npm install)
npm run typecheck
npm start        # runs dist/, so build first
npm test         # all tests, against a temporary MongoDB with email stubbed
node --import tsx --test test/sessions.test.ts   # one file
```

The first test run downloads a MongoDB binary. There is no linter. Swagger UI is at `/api-docs`.

## Configuration

Copy `.env.example` to `.env`. The server exits at startup without `DATABASE_URL` or `JWT_SECRET`. `BREVO_API_KEY`/`EMAIL_FROM` for reset emails (`services/email.ts`; Render's free plan blocks SMTP), `CLIENT_ID` for Google sign-in. `GEMINI_API_KEY` for the AI endpoints (503 without it). `PORT` (3000) and `UPLOAD_DIR` (`./uploads`) are optional, as are `TRUST_PROXY` and `ALLOW_LEGACY_RESET` (see `.env.example`).

Trust `.env.example` over `README.md`: the README lists variable names the code doesn't read (`GOOGLE_CLIENT_ID`, ...), endpoints that don't exist, and links to missing documents.

## Architecture

`routes/<resource>.ts` (Express router plus `@swagger` JSDoc) -> `controllers/<Resource>Controller.ts` (validation, logic and Mongoose calls) -> `models/<resource>.ts`. Only tokens and password resets have a service layer (`services/`). Routers are mounted under `/api` in `app.ts`; auth routes sit directly on `/api` (`/api/login`, `/api/register`, ...).

- `food` holds the recipe catalogue in TheMealDB format (`strMeal`, `strIngredient1..20`, `strMeasure1..20`), plus `info` (estimated time, difficulty, calories) and `credit` (author and licence, which the app must show; only on recipes whose licence asks for it). `recette` holds user-created recipes, with likes, comments and images. They are unrelated collections.
- `/api/ai` (`chat`, `scan`, `limits`) calls Gemini for the app (`services/gemini.ts`), so the key stays on the server. Daily limits per device (`X-Device-Id`), per network and for the whole app are counted in MongoDB (`services/aiUsage.ts`), because the free Render server loses its memory when it sleeps. The app reads `code`, `remaining` and `limit` from the answers.
- Swagger docs are generated from the JSDoc in `routes/*.ts` and `app.ts`. Update the block when changing an endpoint.
- Response shapes differ: `food` returns a bare array, while `ingredients` and `categories` return `{message, count, data}` and a 404 when empty. Handler errors are usually `{error: "text"}`, but the global handler in `middleware/error-handler.ts` returns `{error: {message, status}}`. The Android app parses these, so don't normalise them without changing the app too.

## Authentication

- Login returns `token` (access JWT, 15 minutes) and `refreshToken` (30 days, single use, renewed by `POST /api/refresh`). Reusing an old refresh token ends the session. Sessions are stored hashed in `models/session.ts`; the logic is in `services/tokens.ts`.
- `user.tokenVersion` is embedded in access tokens and stored on sessions. Change passwords through `replacePassword`, which bumps it and so signs the user out everywhere.
- Google sign-in (`POST /api/auth/google`) matches accounts by Google's permanent id (`user.googleId`), never by email. An email that already has a password account gets a 409 with `code: 'email_in_use'`. `CLIENT_ID` must be the web client id the app uses.
- Protect routes with `middleware/auth.ts`: `requireAuth`, then `requireSelf`, `requireOwner` or `requireAdmin`. Take the acting user from `currentUser(req)`, never from the request body. Admins are made by setting `role: 'admin'` in the database.
- `password` is `select: false`; load it with `.select('+password')`. When populating users in a public response, select only public fields.
- Reset flow: `/forgot` returns an opaque token, `/verify` returns a `resetToken`, `/reset` consumes it. Current app versions send only email and password to `/reset`, which works once within 5 minutes of verification unless `ALLOW_LEGACY_RESET=false`.
- Check that body values are strings before using them in a query, or objects become MongoDB operators.
- Uploads go through `imageUpload` in `middleware/upload.ts`, placed after the ownership check.

## Gotchas

- Routes must be registered before `errorHandler.notFound` in `app.ts`.
- Image URLs are hardcoded to `http://localhost:3000` in models and controllers, so they are wrong in production.
- `uploads` is gitignored, but some files in it are tracked.

## Deployment

`render.yaml` describes a Render web service; `swagger.ts` gives production as `https://easykitchenbackend.onrender.com`. Render runs `npm install` then `npm start`, so the `postinstall` script has to produce `dist/`. `ci.yml` type-checks, tests and boots the build; `jekyll-gh-pages.yml` publishes the repo to GitHub Pages on push to `main`.

## Accounts and AI limits

- App 1.2 and later create accounts with `/api/signup` and `/api/signup/confirm`: nothing is stored in `users` until the emailed code is confirmed. `/api/email/code` and `/api/email/confirm` do the same for accounts made earlier. Codes and their limits are in `services/emailCodes.ts`.
- `/api/ai/*` needs a signed-in account with a confirmed email or a Google account (`middleware/ai-access.ts`). Requests count toward the device and the account, whichever runs out first (`services/aiUsage.ts`).
- Older app versions can still use `/api/register` and the AI without an account until `LEGACY_APPS_UNTIL`. Remove that code once the day has passed.
- All daily counters are in one collection (`services/counters.ts`), with ids and addresses stored as keyed hashes.

## Recipe translations

- The catalogue in the database is English. `translations/fr.json` and `translations/ar.json` hold the translated texts, which `GET /api/translations/:language` sends (compressed, with an ETag; the app keeps a copy).
- `meals`, `ingredients`, `areas` and `categories` are keyed by the English text in lower case; `steps` by recipe id, with exactly as many steps as the app splits the English instructions into. Measures have `#` in place of each number, in the same order, and must start with `#` when the English does. `test/translations.test.ts` checks this.
- Changing an English text in the database loses its translation until the file has the new key. Missing texts show in English.

## Recipe nutrients

- `nutrition/recipes.json` holds calories, protein, carbs, fat, fibre and sugar per serving by recipe id. `services/nutrition.ts` adds them to `info` (`info.nutrition`) when a recipe is sent, and replaces `caloriesPerServing` (and a few wrong `servings`), so the values in the database are only used for recipes missing from the file. `scripts/save-nutrition.ts` copies them into the database, so that it holds the same values; the file stays the source.
- They are calculated from the ingredients with USDA SR Legacy data (public domain), by scripts kept outside this repo. Recipes without amounts for their main ingredients are left out on purpose: don't fill them with guesses.
- Community recipes are calculated when they are sent, by `services/ingredientNutrition.ts`: the same rules, with the foods of `nutrition/foods.json` (written by those scripts, don't edit it by hand). One ingredient that isn't known, or an unclear amount that matters, or calories more than 2.5 times above or below the AI's estimate, means no result: the AI's estimate stays and there are no nutrients.

## Community recipes

- Users share recipes with `POST /api/community/recipes`. They wait in `models/communityRecipe.ts` until `services/community.ts` has reviewed them: Gemini checks, corrects and translates the recipe into English, French and Arabic (`services/recipeReview.ts`), and approved ones are copied into `foods` with the same id and `credit.author`. The same request chooses the picture, from the author's own photo and free ones found on Wikimedia Commons, or Openverse when that fails (`services/pictures.ts`). Only when none fits are more names searched, which takes a second request; until one is found the app shows its own drawing. Reviews start after sharing, at startup and every 10 minutes.
- Every field of a recipe must be sent, even when empty: installed apps fail to read the whole catalogue when one is missing. `test/community.test.ts` checks this.
- A review takes one or two AI requests from the daily total of the app, at most `AI_REVIEWS_PER_DAY`. Without any left, recipes wait for the next day.
- `POST /api/community/reports` emails `REPORTS_EMAIL`. Community recipes are hidden after `REPORTS_TO_HIDE` reports, each from a different account and a different device (`X-Device-Id`), and the email has a signed link to hide, show or delete them. The reason `removal` always sends an email, also from someone who reported the recipe before.
- Photos from users are in S3-compatible storage (`services/storage.ts`, `MEDIA_*`), never on this server's disk or in MongoDB. Apps load them from `MEDIA_PUBLIC_URL`. Whatever deletes a recipe must also call `deletePhotos`.
- Published texts are added to `/api/translations`. After changing what is published, call both `forgetCatalogue` and `forgetTranslations`.
- Never send the author's name or email to Gemini. Usernames that are email addresses are cut at the @ (`publicName`).
- `POST /api/ai/recipe` completes a half-written recipe for the app's form (`services/recipeFill.ts`). It keeps the user's name, servings and minutes, saves nothing and counts as a chef question.
