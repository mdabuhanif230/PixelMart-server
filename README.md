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

## Quick start

```bash
npm install
cp .env.example .env        # fill in MONGODB_URI, BETTER_AUTH_SECRET, Stripe keys
npm run seed                # demo data (admin/seller/buyer accounts, 17 products, orders)
npm run dev                 # http://localhost:5000
```

`BETTER_AUTH_SECRET` **must match** the client's `BETTER_AUTH_SECRET` — it signs the
JWT that this API verifies.

## Scripts

| Script            | Purpose                        |
| ----------------- | ------------------------------ |
| `npm run dev`     | tsx watch, hot reload          |
| `npm run build`   | tsc → `dist/`                  |
| `npm start`       | run the built server           |
| `npm run seed`    | reset + populate demo data     |
| `npx tsc --noEmit`| typecheck only                 |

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

Every protected route runs `verifyToken` + the appropriate role guard
(`verifyAdmin` / `verifySeller` / `verifyBuyer`); blocked accounts are rejected
on every request because the user is re-loaded from the DB.

## Demo accounts (after seed)

| Role   | Email                 | Password     |
| ------ | --------------------- | ------------ |
| Admin  | admin@pixelmart.com   | Admin@1234   |
| Seller | nusrat@pixelmart.com  | Seller@1234  |
| Buyer  | rafi@pixelmart.com    | Buyer@1234   |

## Environment

See `.env.example` — all secrets live in `.env` (git-ignored). Never expose
`STRIPE_SECRET_KEY`, `BETTER_AUTH_SECRET` or `AI_API_KEY` to the client.
