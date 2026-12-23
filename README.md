# PixelMart API — Express + TypeScript

Backend for the PixelMart digital-product marketplace. Powers authentication checks,
the product catalogue, orders, Stripe payments, dashboards and AI recommendations
for the Next.js client.

## Stack

- **Runtime**: Node.js + Express 5 + TypeScript (ESM)
- **Database**: MongoDB via Mongoose — 6 collections, indexed for the hot queries
- **Auth**: Better Auth session (on the Next.js side) → HS256 **JWT** verified here
- **Payments**: Stripe PaymentIntents + webhook (raw-body signature verification)
- **Uploads**: Multer — public images in `uploads/`, private product files in `private/`
- **Validation**: Zod on every request body
- **AI discovery**: query-based `/api/ai/recommend` through Express, plus a local relevance fallback
- **Personalized picks**: `/api/ai/for-you` ranks approved products from wishlist and paid-purchase interests without adding a collection
- **Chatbot**: Google Gemini `/api/chatbot/chat` with live catalogue context and key kept server-side

## Quick start

```bash
npm install
cp .env.example .env        # fill in MONGODB_URI, BETTER_AUTH_SECRET, Stripe keys, GEMINI_API_KEY
npm run seed                # demo data (admin/seller/buyer accounts, 17 products, orders)
npm run dev                 # http://localhost:5000
```

`BETTER_AUTH_SECRET` **must match** the client's `BETTER_AUTH_SECRET` — it signs the
JWT that this API verifies.

The chatbot needs `GEMINI_API_KEY` (server-side only) from Google AI Studio;
`GEMINI_MODEL` defaults to `gemini-3.5-flash-lite`. When the key is missing or the
API is unreachable, `/api/chatbot/chat` returns a friendly canned reply with
`source: "fallback"` so the UI never hard-errors.

## Scripts

| Script            | Purpose                        |
| ----------------- | ------------------------------ |
| `npm run dev`     | tsx watch, hot reload          |
| `npm run build`   | tsc → `dist/`                  |
| `npm start`       | run the built server           |
| `npm run seed`    | reset + populate demo data     |
| `npm run test`    | Vitest + Supertest (in-memory MongoDB) |
| `npm run test:watch` | watch mode                  |
| `npm run typecheck` | typecheck only              |
| `npm run migrate:notifications` | dry-run legacy notification migration |

CI runs typecheck → test → build on every push/PR (`.github/workflows/ci.yml`).
`mongodb-memory-server` downloads mongod in CI; locally set `MONGOMS_SYSTEM_BINARY`
to reuse an existing binary.

Note: the seeded admin password lives in `src/seed/seed.ts` for the demo only —
replace it with a `SEED_ADMIN_PASSWORD` env value before sharing this repo.

## API surface (prefix `/api`)

- `GET  /health` — liveness
- `GET  /categories` — categories + product counts (aggregation)
- `GET  /products` — search / filter / sort / pagination (server-side), plus
  `/featured`, `/trending`, `/recent`, `/best-selling`
- `POST /upload/image` — authenticated profile image upload (max 5 MB)
- `POST /products/seller/products` — multipart create (`file`, `thumbnail`, `previews`)
- `PATCH /admin/products/:id/status` — approve / reject (reason) / archive
- `POST /orders` — checkout with **DB-frozen prices** → Stripe PaymentIntent
- `GET  /orders/:id/verify` — sync real Stripe status into the DB
- `GET  /orders/:id/download/:itemId` — private file, purchase-gated
- `POST /payments/webhook` — Stripe events (raw body, signature checked)
- `POST /reviews` — purchase-gated, one per product, never on own listings
- `POST /applications` → `PATCH /admin/applications/:id` — seller approval flips role
- `GET  /sellers/sales` — per-item ledger with gross/fee/net (aggregation)
- `GET  /admin/users` / `PATCH /admin/users/:id/role|block` — RBAC management
- `GET  /stats/buyer|seller|admin|platform` — dashboard aggregations
- `POST /ai/recommend` — query-based AI product recommendations from the live catalogue (with local fallback)
- `GET /ai/for-you` — personalized approved-product picks from saved and purchased products; guests get popular picks
- `POST /chatbot/chat` — Gemini-powered support/shopping chat (public, catalog-grounded, graceful fallback)
- `GET  /chatbot/status` — whether the Gemini key is configured

Every protected route runs `verifyToken` + the appropriate role guard
(`verifyAdmin` / `verifySeller` / `verifyBuyer`); blocked accounts are rejected
on every request because the user is re-loaded from the DB.

## Demo accounts (after seed)

| Role   | Email                 | Password     |
| ------ | --------------------- | ------------ |
| Admin  | mhabuhanif230@gmail.com | Hanif15387126 |
| Seller | nusrat@pixelmart.com  | Seller@1234  |
| Buyer  | rafi@pixelmart.com    | Buyer@1234   |

To set a new password for the seeded admin without wiping marketplace data, run
`npm run admin:reset-password` from `server/`. Enter and confirm the password in
the terminal prompt; input is not displayed. This requires the server `.env` to
point at the same MongoDB database as the client.

Notifications are embedded in user records. `npm run migrate:notifications`
only reports the legacy notification count by default. After deploying the
embedded-notification backend, verify the configured database and run
`npm run migrate:notifications -- --apply --drop-legacy --backend-updated`.
The script verifies each migrated notification before dropping the old
`notifications` collection and refuses to drop it if a recipient or record
cannot be verified.

## Environment

See `.env.example` — all secrets live in `.env` (git-ignored). Never expose
`STRIPE_SECRET_KEY`, `BETTER_AUTH_SECRET` or `AI_API_KEY` to the client.
