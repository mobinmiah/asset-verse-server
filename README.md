# AssetVerse Backend

Express API for AssetVerse. It uses Firebase Admin for identity verification, MongoDB's native driver for data access, JWT for API access tokens, and Stripe Checkout and webhook verification.

## Development

Use Node.js 22 or newer. Copy `.env.example` to `.env` and supply the MongoDB URI, a random access-token secret, Stripe API and webhook secrets, and base64 encoded Firebase Admin service-account JSON. From this directory run `npm ci`, then `npm start`. Run `npm test` for focused authorization and input-validation checks. Initialize collections and indexes with `npm run db:indexes`; add optional private demo data with `npm run db:seed` after configuring unique demo credentials.

`npm run audit` runs the dependency audit. API route authorization and data scope are documented in `../docs/authorization.md`.

## Main dependencies

Express, CORS, dotenv, Firebase Admin, jsonwebtoken, MongoDB, and Stripe. Exact versions are pinned in `package.json` and `package-lock.json`.
