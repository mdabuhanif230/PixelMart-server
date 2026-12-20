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
- **AI**: OpenAI-compatible `/api/ai/recommend` with a local relevance fallback
- **Chatbot**: Google Gemini `/api/chatbot/chat` with live catalogue context and key kept server-side

## Quick start

```bash
npm ci
cp .env.example .env        # configure database, auth, payment, AI and seed values
npm run seed                # development only; clears existing marketplace data
npm run dev                 # http://localhost:5000
```

Set `SEED_ADMIN_PASSWORD`, `SEED_SELLER_PASSWORD` and `SEED_BUYER_PASSWORD` in
`.env` before seeding. The admin email defaults to `admin@example.test`; override
it with `SEED_ADMIN_EMAIL` if needed. Never use seed credentials in production.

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

CI runs typecheck → test → build on every push/PR (`.github/workflows/ci.yml`).
`mongodb-memory-server` downloads mongod in CI; locally set `MONGOMS_SYSTEM_BINARY`
to reuse an existing binary.

## API surface (prefix `/api`)

- `GET  /health` — liveness
- `GET  /categories` — categories + product counts (aggregation)
- `GET  /products` — search / filter / sort / pagination (server-side), plus
  `/featured`, `/trending`, `/recent`, `/best-selling`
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
- `POST /ai/recommend` — AI product recommendations
- `POST /chatbot/chat` — Gemini-powered support/shopping chat (public, catalog-grounded, graceful fallback)
- `GET  /chatbot/status` — whether the Gemini key is configured

Every protected route runs `verifyToken` + the appropriate role guard
(`verifyAdmin` / `verifySeller` / `verifyBuyer`); blocked accounts are rejected
on every request because the user is re-loaded from the DB.

## Seeded accounts (development only)

Seed passwords are read from the local `.env` file and are not stored in source or documentation. The admin email defaults to `admin@example.test` and can be overridden with `SEED_ADMIN_EMAIL`.

## Environment

See `.env.example` — all secrets live in `.env` (git-ignored). Never expose
`STRIPE_SECRET_KEY`, `BETTER_AUTH_SECRET` or `AI_API_KEY` to the client.
