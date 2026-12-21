# TWELVE C — SYSTEM ARCHITECTURE & AUTHORITATIVE EXECUTION MAP

## 1. Repository Layout & Phase Separation

| Directory | Purpose | Production Role |
|---|---|---|
| `phase1-engine/` | Pure Python Zimbabwean QPD calculation, Section 13C, rolling-estimate, PDF (`reportlab`), and Excel (`openpyxl`) library (`zimra_qpd`). | Authoritative reference tax engine & test suite. |
| `phase2-backend/` | FastAPI + async SQLAlchemy 2.x + Alembic API service (`Dockerfile`, Render-compatible). Bundles `phase2-backend/engine/zimra_qpd/` synced identically with `phase1-engine/src/zimra_qpd/`. | Dedicated Python backend API when `BACKEND_URL` / `API_INTERNAL_URL` / `NEXT_PUBLIC_API_URL` is configured on Vercel or Render. |
| `phase3-frontend/` | Next.js 14 App Router UI + `/api/[...path]` Route Handler + standalone PostgreSQL (`pgAdapter.ts`) / TypeScript mirror engine (`zimraMath.ts`). | Vercel production deployment (`https://twelve-c.vercel.app/`). Operates either as a proxy/BFF to Phase 2 OR standalone directly against Neon PostgreSQL. |
| `phase4-fiscal/` | Separate future ZIMRA FDMS fiscalisation module. | **Explicitly isolated.** Must not be merged into Phase 3 QPD accounting flows. |
| `.github/workflows/test.yml` | CI pipeline running Phase 1 pytest, engine byte-parity, Phase 2 FastAPI tests + single-head Alembic check, and Phase 3 typecheck/unit/lint/build. | Automated quality gate on pushes and pull requests. |

---

## 2. Production Dual-Mode Topology

```
                        +-----------------------------+
                        |  Browser (Next.js React UI) |
                        |  - Forms, live preview      |
                        |  - qpdPreview.ts / Math     |
                        +--------------+--------------+
                                       |  HTTPS (/api/*, HttpOnly cookies)
                                       v
+-----------------------------------------------------------------------------+
| Vercel (phase3-frontend — Next.js App Router, /src/app/api/[...path]/route.ts) |
|                                                                             |
|  1. /api/plugins/*  ---> Always handled locally in Next.js (plugins.ts)      |
|  2. BACKEND_URL / API_INTERNAL_URL / NEXT_PUBLIC_API_URL set?               |
|     ├── YES (Proxy Mode):                                                   |
|     │     Forwards /api/* -> FastAPI (phase2-backend on Render), forwarding |
|     │     Authorization, Cookies, Origin, X-Forwarded-* & rewriting cookies |
|     └── NO (Standalone Next.js Mode):                                       |
|           Requires DATABASE_URL (Neon PostgreSQL) in production; uses       |
|           app_* tables via pgAdapter.ts + zimraMath.ts + server/exports.ts  |
+------------------------------+------------------------------+---------------+
                               |                              |
              (Proxy Mode)     v                              | (Standalone Mode)
+----------------------------------------------+              |
| phase2-backend (FastAPI on Render / Docker)  |              |
| - run_migrations.py -> alembic upgrade head  |              |
| - engine/zimra_qpd (authoritative Python)    |              |
| - Auth, MFA, Brevo, Exports, SlowAPI         |              |
+----------------------+-----------------------+              |
                       |                                      |
                       +------------------+-------------------+
                                          v
                        +-------------------------------------+
                        | Neon PostgreSQL                     |
                        | - Phase 2 Alembic tables (users,    |
                        |   businesses, qpd_calculations,     |
                        |   qpd_payments, ...)                |
                        | - Phase 3 app_* tables (app_users,  |
                        |   app_businesses,                   |
                        |   app_qpd_calculations,             |
                        |   app_qpd_payments,                 |
                        |   app_tinyfish_usage, ...)          |
                        +-------------------------------------+
```

---

## 3. Answers to the Nine Core Architectural Questions

1. **What runs in the browser:**
   - Next.js client React components (`src/app/dashboard/...`, `PaymentTracker.tsx`, `RollingEstimate.tsx`, `AuthCard.tsx`).
   - Instant interactive QPD preview calculations (`src/lib/qpdPreview.ts` -> `src/lib/zimraMath.ts`) and browser-side rolling estimates (`rollingEstimate.ts`).
   - Browser-initiated API requests via `src/lib/api.ts` using HttpOnly refresh cookies (`twelvec_refresh` / `twelvec_study_refresh`) and short-lived access tokens kept in memory / `sessionStorage`.

2. **What runs on Vercel:**
   - The `phase3-frontend` Next.js 14 server (`src/app/api/[...path]/route.ts`, `src/lib/server/*`).
   - Handles `/api/plugins/*` (TinyFish agent runner, Render deploy/status admin control, Resend/Brevo helper metadata).
   - Either proxies all non-plugin `/api/*` requests to `phase2-backend` via `tryProxyToBackend()`, OR (when no backend URL is set) serves the full API directly using PostgreSQL (`pgAdapter.ts`). In `NODE_ENV=production`, in-memory `store.ts` fallback is blocked (`503`) for all core financial/auth routes unless `DATABASE_URL` or `BACKEND_URL` is configured.

3. **What runs on the FastAPI backend:**
   - `phase2-backend` (`uvicorn app.main:app` behind `scripts/run_migrations.py`) on Render (or Docker).
   - Authoritative Python QPD engine (`phase2-backend/engine/zimra_qpd`), SQLAlchemy 2 async ORM (`users`, `businesses`, `qpd_calculations`, `qpd_payments`, `capital_assets`, `monthly_income_entries`, `refresh_tokens`, `consumed_mfa_challenges`), Alembic migrations, SlowAPI rate limiting, and Python PDF/XLSX working-paper exports.

4. **Where tax calculations happen:**
   - **Browser preview only:** `phase3-frontend/src/lib/zimraMath.ts` (mirrors Python rules for immediate form feedback). Never trusted for persistence.
   - **Saved QPD persistence:** Always recomputed server-side on `POST /businesses/{id}/qpd-calculations` using registered rates from `tax_rules.py` / `TAX_RULE_REGISTRY` (ignoring any browser-supplied `tax_rate` or `aids_levy_rate`).
     - In Proxy Mode -> Python `zimra_qpd.calculator.calculate_qpd` (authoritative).
     - In Standalone Mode -> Server-side `calculateQpd` in `zimraMath.ts` (`route.ts`), which is verified field-by-field against `phase1-engine` via `engineParity.test.ts`.

5. **Where data is stored:**
   - **Primary cloud database:** Neon PostgreSQL (`DATABASE_URL`).
   - **Phase 2 tables:** Managed exclusively by Alembic (`users`, `businesses`, `qpd_calculations`, `qpd_payments`, `capital_assets`, `monthly_income_entries`, `refresh_tokens`, `consumed_mfa_challenges`).
   - **Phase 3 standalone tables (`app_*`):** Auto-bootstrapped idempotently by `pgAdapter.ts` (`app_users`, `app_businesses`, `app_qpd_calculations`, `app_qpd_payments`, `app_capital_assets`, `app_monthly_income_entries`, `app_refresh_tokens`, `app_mfa_consumed`, `app_tinyfish_usage`). Note: Phase 2 and Phase 3 intentionally use separate table namespaces when sharing a Neon database so schemas never collide.
   - **Local dev / CI unit fallback:** Ephemeral `globalThis` memory (`store.ts`) only when `DATABASE_URL` is unset outside production; SQLite in-memory/temp DB for Phase 2 unit tests (`pytest`).

6. **How authentication works:**
   - Email + password (Argon2 in Phase 2; `scrypt` in Phase 3 standalone) with mandatory email 6-digit OTP verification when `BREVO_API_KEY` is configured.
   - Google OAuth ID-token verification (`GOOGLE_CLIENT_ID`).
   - TOTP MFA with AES-256 encrypted secrets (`MFA_ENCRYPTION_KEY`) and single-use consumed-challenge replay prevention (`consumed_mfa_challenges` / `app_mfa_consumed`) + TOTP step monotonicity (`mfa_last_totp_step`).
   - Rotating refresh tokens stored as SHA-256 hashes in HttpOnly cookies with reuse-detection revocation across the user's session family; anonymous "Study / Guest" sessions (`twelvec_study_refresh`) scoped to synthetic research accounts.

7. **Which services are external:**
   - **Neon PostgreSQL**: Persistent primary database (`DATABASE_URL`).
   - **Brevo SMTP API**: Transactional verification and password-reset emails (`BREVO_API_KEY`).
   - **TinyFish Web Agent (`agent.tinyfish.ai`)**: Optional RBZ exchange-rate & ZIMRA tax-update extraction (`TINYFISH_API_KEY`), DNS/SSRF-guarded.
   - **Render API (`api.render.com`)**: Optional admin-allowlisted deployment trigger & status check (`RENDER_API_KEY`, `ADMIN_EMAILS`).
   - **Google OAuth (`oauth2.googleapis.com`)**: ID-token validation (`GOOGLE_CLIENT_ID`).
   - **Redis / Memcached (optional):** Shared SlowAPI rate-limit backend (`RATE_LIMIT_STORAGE_URL`).

8. **How deployments are connected:**
   - GitHub `24kcee-spec/twelve-c` -> GitHub Actions CI (`.github/workflows/test.yml`).
   - Vercel project `prj_d7G34kSS7dINeo6WEIVtVm4diREX` builds `phase3-frontend` (`https://twelve-c.vercel.app/`).
   - If `BACKEND_URL` / `API_INTERNAL_URL` / `NEXT_PUBLIC_API_URL` is set on Vercel, `/api/*` proxies to the Render Phase 2 FastAPI service. Otherwise Vercel connects directly to Neon via `DATABASE_URL`. Both codebases share the exact same Neon environment/database patterns when deployed together or independently.

9. **Which component is authoritative when two implementations exist:**
   - **Tax math:** `phase1-engine/src/zimra_qpd/` (and its identical copy in `phase2-backend/engine/zimra_qpd/`) is the canonical reference specification; `zimraMath.ts` is kept in lockstep and guarded by `engineParity.test.ts`.
   - **Database schema:** Alembic (`phase2-backend/alembic/versions/`) for FastAPI deployments; `pgAdapter.ts` (`app_*` tables) for standalone Next.js deployments. Both enforce identical constraints (one active calculation per `(business_id, tax_year, quarter)`, idempotent payment keys, lineage tracking, and transaction locking).
   - **Plugins (`/api/plugins/*`):** Always `phase3-frontend/src/lib/server/plugins.ts`, even when `BACKEND_URL` is configured.


---

## 4. Runtime configuration evidence update — 21 December 2026

Vercel project environment-variable metadata was inspected without decrypting or displaying any values. A production/preview variable named NEXT_PUBLIC_API_URL was present. The Next.js route handler checks BACKEND_URL, then API_INTERNAL_URL, then NEXT_PUBLIC_API_URL; a non-empty value selects Proxy Mode. No DATABASE_URL, BACKEND_URL or API_INTERNAL_URL entry appeared in the Vercel environment metadata returned during this inspection.

**Limitation:** The NEXT_PUBLIC_API_URL value was not retrieved. The metadata therefore suggests Proxy Mode but does not independently prove that the value is non-empty or identify the target service. Confirm the execution mode in Vercel and the separate backend's runtime configuration without printing credentials or credential-bearing URLs.

Phase 2 SlowAPI reads RATE_LIMIT_STORAGE_URL and defaults to memory:// if unset. Vercel metadata does not establish whether that backend setting is configured on the separately hosted service. Do not claim shared Redis/Memcached rate limiting is active until this is confirmed.


---

## 5. Confirmed production API execution mode — 21 December 2026

The live GET /api/health response was:

{"status":"ok","rule_version":"2026.2","supported_tax_years":[2025,2026]}

The standalone Phase 3 health fallback returns an additional storage field (postgres, unavailable or memory). That field is absent from the live response. The route handler maps the frontend health path to the Phase 2 FastAPI service root when proxy mode is selected. Together with the Vercel environment metadata showing a configured NEXT_PUBLIC_API_URL entry, this confirms the deployed core API uses Phase 2 Proxy Mode.

The actual backend host/value was not retrieved. The separate Phase 2 service's RATE_LIMIT_STORAGE_URL value was not available for inspection. The code supports shared Redis/Memcached storage, but whether it is active in production remains unverified. The Phase 3 process-local limiter is not the core API limiter in the observed production mode.