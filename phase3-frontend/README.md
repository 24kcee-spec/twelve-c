# Twelve C — Web Application (Phase 3)

Next.js (App Router) + TypeScript + Tailwind CSS web frontend and same-origin BFF (`/api/*`) for ZIMRA ITF 12C Quarterly Payment Date (QPD) calculations, reconciliation, payment ledgers, and working-paper exports.

## Architecture Overview

- **Browser UI (`src/app`, `src/components`)**: Communicates strictly over same-origin `/api/*` endpoints using HTTP-only session cookies and CSRF protection; tokens are never stored in browser `localStorage`.
- **Same-origin BFF & PostgreSQL Mode (`src/app/api/[...path]`, `src/lib/server/*`)**:
  - When `BACKEND_URL` is configured, proxies authenticated requests and forwards cookies cleanly to the FastAPI backend (`phase2-backend`).
  - When `BACKEND_URL` is unset and `DATABASE_URL` is set, serves routes directly against PostgreSQL with automatic schema initialization and full feature parity (auth, MFA, businesses, calculations, revisions, append-only payments, exports).
- **Real-Time Client Engine Parity (`src/lib/zimraMath.ts`, `src/lib/qpdPreview.ts`)**: Mirrors the Python `zimra_qpd` engine (50:50 basis transfers, Par. 1B currency of trade, corporate/SEZ/exporter rates, Notice 58 fixed obligations, Section 13C US$10,000 cap & carry-forward ledger, Section 80 / directors' fees WHT prepayments, and carried-forward prior QPD payments).

## Key Features

- **Landing, Learn & Tutorial (`/`, `/learn`, `/tutorial`)**: Interactive QPD schedule breakdown (10% / 25% / 30% / 35%), Section 13C rules, and TaRMS filing workflow guidance.
- **Auth & Research Study Mode (`/login`, `/register`, `/mfa`, `/study`, `/account`)**: Email/password auth with HTTP-only refresh cookies, TOTP MFA enrollment/challenge, and isolated anonymous `/study` guest sessions.
- **Multi-Business Dashboard (`/dashboard`, `/dashboard/[businessId]`)**:
  - Overview & live QPD status strip (`Paid in full`, `Partial`, `Nil · no tax due`, `Overdue`).
  - **Results Panel**: Tax computation (W1) with 50:50 excess-USD transfer explanation, Currency split (W2), QPD schedule (W3), and copy-ready TaRMS ITF 12C figures (W4).
  - **Payment Tracker**: Quick settlement confirmation plus append-only dated payment & reversal ledger with TaRMS PRN / receipt references.
  - **Reconciliation & Working Papers**: Responsive quarter-by-quarter reconciliation with stale carry-forward detection, Excel (`.xlsx`) workbook export, and PDF working-paper export.
  - **History & Revisions**: Filterable calculation history (`All` / `Active` / `Superseded` / `Voided`), safe revision workflow with payment carry-over, and non-destructive `Void` audit trail.
- **New / Revise Calculation (`/dashboard/[businessId]/new`)**: Guided form with local unsaved-draft auto-save/restore (`Discard draft`), accessible validation summary banner, prominent Exchange Rate header card, Monthly Income calculator, Asset Register (SIA), guided Section 13C eligibility & evidence workflow, WHT prepayment breakdown, and sticky Live QPD Preview.

## Development & Verification Commands

```bash
cd phase3-frontend
npm install
npm run dev
```

Run checks and production build (`node:test` + `tsc` + `lint` + Next.js Vercel build):

```bash
# TypeScript & unit tests
npx tsc --noEmit
npx --yes tsx --test src/lib/*.test.ts src/lib/server/*.test.ts

# Linter & production build
npm run lint
npm run build
```

## Production Storage Notes

- In production (`VERCEL=1` or `NODE_ENV=production`), configure either `BACKEND_URL` (pointing to `phase2-backend`) or `DATABASE_URL` (PostgreSQL). The BFF refuses to fall back to ephemeral in-memory storage in production and returns `503` if neither is configured.
- Verify readiness at `GET /api/health`.
