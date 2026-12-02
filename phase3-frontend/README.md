# Twelve C — web frontend (Phase 3)

Next.js 14 (App Router) + TypeScript + Tailwind frontend for the ZIMRA QPD
calculator, wired to the Phase 2 FastAPI backend (`zimra_qpd_api`).

## What's here

- **Landing page** (`/`) — the product's thesis: the QPD schedule is 10/25/30/35,
  not four equal chunks, visualised as the "Quarterly Rhythm" rail.
- **Auth**: register (`/register`), login (`/login`), TOTP MFA challenge (`/mfa`),
  matching the backend's `mfa_pending_token` hand-off exactly.
- **Dashboard** (`/dashboard`): create/list businesses (multi-entity).
- **Business detail** (`/dashboard/[businessId]`): the QPD calculation form
  (USD + ZIG sales and deductions), full results breakdown (ratios, adjusted
  income/deductions, tax + AIDS levy, schedule), calculation history, and
  payment tracking that calls `POST /businesses/{id}/qpd-calculations/{id}/payments`.
- **Account** (`/account`): TOTP MFA enrollment with QR code, and disable flow.

Every request shape in `src/lib/types.ts` and `src/lib/api.ts` was written
directly against the Phase 2 route/schema files (`app/api/routes/*.py`,
`app/schemas/*.py`) — field names and endpoint paths match exactly.

## Important — what this session could and couldn't verify

This session doesn't have network or Node access in its sandbox, so **this
code has not been run, built, or type-checked** — no `npm install`, no
`next build`, no browser render. It was written carefully against the actual
Phase 2 schemas rather than guessed, but you should still run a build before
relying on it:

```bash
cd zimra-qpd-web
npm install
cp .env.example .env.local   # point NEXT_PUBLIC_API_URL at your running API
npm run dev
```

If `npm run build` throws type errors, they're almost certainly small
(an import path, a prop mismatch) — nothing here depends on unverified
business logic, since all the tax math still lives in the Phase 1/2 engine,
not in this frontend.

## Running the full stack together

1. Start the Phase 2 backend (see `zimra_qpd_api/README.md` — Docker Compose
   for Postgres, then `uvicorn app.main:app --reload`).
2. `npm install && npm run dev` here.
3. Visit `http://localhost:3000`, register an account, add a business, run
   a calculation.

## Known gaps (be upfront about these before calling it done)

- **Token storage**: access/refresh tokens are kept in `localStorage` for
  simplicity. That's fine for a student project or early demo, but before
  any real users touch this, move to httpOnly cookies set by a backend
  route so tokens aren't reachable from JS (XSS blast radius).
- **No forgot-password flow** — not in the Phase 2 API yet either.
- **No business edit/delete UI** — the API supports `PATCH`/`DELETE` on
  `/businesses/{id}`, the frontend only exposes create + view so far.
- **No middleware-based route protection** — auth is enforced client-side
  (`AuthGuard`), which is enough to stop casual navigation but not a
  substitute for the API's own auth checks (which are real and enforced
  server-side already).

## Next step: Phase 4

Desktop (Tauri) and Android (Capacitor) shells wrapping this same web build,
per the original blueprint — nothing in this frontend needs to change for
that, since both just point a webview at the built Next.js app.



## Anonymous research study access

The temporary `/study` entry point starts an anonymous server-side session and
opens the **same Twelve C application** used by registered users. Participants
do not register, enter an email address, or set a password.

- The API issues a revocable, HTTP-only research-session cookie and an access
  token for an internal guest identity. This is not a participant account and
  cannot be used to sign in through the normal login form.
- The normal dashboard, business profile, QPD calculation engine, calculation
  history, payment confirmation, capital asset register, monthly income,
  compliance view, PDF export and Excel export are used without a separate
  study implementation.
- All participant actions use the existing authenticated API routes. Business
  profiles, calculations, payments, assets and monthly-income records are saved
  in the existing database and scoped to that anonymous research identity.
- Research sessions use a separate cookie from normal accounts. Starting or
  ending a study session does not overwrite a normal account's refresh cookie.
  A normal sign-in clears the research-session cookie.
- The interface labels the session and tells participants that entries are
  saved through the Twelve C API. Participants should use only fictional
  information supplied by the researcher.
- Starting a session is rate-limited. Ending it revokes the research refresh
  token; saved records remain in the database for the researcher's analysis
  and retention process.

To start a participant session, open `/study`. The frontend creates or resumes
the anonymous session and redirects to the ordinary `/dashboard`. No study-
specific environment variable, client-side tax engine, local-only storage, or
alternate export implementation is required.

This is temporary research access. Remove the `/study` entry point and the
three `/auth/study-*` API routes after the study, and then clean up guest
identities and associated records in accordance with the approved data
retention plan.


## Production storage and session reliability

The Next.js API has two supported production modes:

1. **External Phase 2 API (recommended when already deployed):** set `BACKEND_URL` in the Vercel project to the reachable HTTPS URL of the FastAPI service. The Next.js `/api/*` route proxies API requests and forwards auth cookies. The backend itself must have a persistent PostgreSQL `DATABASE_URL` and a stable `JWT_SECRET_KEY`.
2. **Built-in Next.js API:** leave `BACKEND_URL` unset and set `DATABASE_URL` in Vercel to a shared PostgreSQL database. The app creates its required tables on first use. When `JWT_SECRET_KEY` is not supplied, the built-in API stores a stable signing key in PostgreSQL.

The browser uses same-origin `/api` requests. `NEXT_PUBLIC_API_URL` is accepted only as a backward-compatible server-side proxy alias; it is not read directly by the browser.

**Do not run the production API on the in-memory fallback.** Vercel Functions can serve consecutive requests from different instances. A `globalThis` Map or a random JWT secret held in one instance is not shared with another. That makes a session appear to start successfully and then fail on a later business lookup or refresh, while data written in memory can disappear. In-memory storage remains available for local development only; production API requests now return HTTP 503 when neither a working backend nor PostgreSQL is available.

After setting the Vercel environment variables, redeploy and verify `/api/health`. The built-in API should return `{"status":"ok","storage":"postgres"}`. When the external FastAPI proxy is used, `/api/health` maps to its implemented `GET /` readiness route.
