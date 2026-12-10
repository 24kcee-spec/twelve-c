# ZIMRA QPD Calculator — API (Phase 2)

FastAPI backend wrapping the `zimra_qpd` calculation engine (`phase1-engine`), with accounts, multi-business support, taxpayer classification, append-only payment ledgers, calculation revision history, working-paper exports, and TOTP MFA.

## Stack

| Layer | Tech |
|---|---|
| API | FastAPI (async) |
| DB | PostgreSQL 16 (Neon / Docker) |
| ORM / migrations | SQLAlchemy 2.0 (async) + Alembic |
| Auth | JWT (access + rotating refresh tokens, server-side revocation, HTTP-only cookies) |
| Password hashing | Argon2id |
| MFA | TOTP (RFC 6238), QR-code enrollment |
| Rate limiting | slowapi |
| Exports | `openpyxl` Excel workbooks + `reportlab` PDF working papers |

## 1. Prerequisites

- Docker + Docker Compose (optional for local Postgres) or a PostgreSQL URL
- Python 3.12+

## 2. First-time setup

```bash
cd phase2-backend
cp .env.example .env
```

Set in `.env`:
- `DATABASE_URL` and `DATABASE_URL_SYNC` — PostgreSQL connection strings.
- `JWT_SECRET_KEY` — high-entropy secret (`python3 -c "import secrets; print(secrets.token_urlsafe(64))"`).
- `CORS_ORIGINS` — comma-separated allowed frontend origins.
- `ALLOW_INSECURE_DEFAULTS=false` in production (startup enforces strong secret configuration when non-dev).

## 3. Run database migrations

```bash
python scripts/run_migrations.py
```

Migrations maintain a single linear head (`alembic heads`). Revision `c8d1f3a5e2b1` adds calculation revision lifecycle (`status`, `superseded_by_id`) and the append-only `qpd_payments` ledger table. Revision `f1a2b3c4d5e6` adds `voided_at`, `idempotency_key`, `source_payment_id`, `is_date_inferred`, and PostgreSQL partial unique indexes enforcing one active calculation per quarter and idempotent payment keys. `scripts/run_migrations.py` acquires a PostgreSQL advisory lock and validates `MFA_ENCRYPTION_KEY` prior to invoking Alembic.

## 4. Start the API

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Readiness checks:
- `GET /` -> `{"status": "ok", "rule_version": ..., "supported_tax_years": [...]}` (the Next.js frontend proxy maps `/api/health` to `/` on Phase 2).

## 5. Running tests (SQLite in-memory)

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
pip install -e ./engine
python3 -m pytest tests/ -v
```

Test suites cover auth + MFA + production fail-closed checks (`test_auth.py`), businesses & QPD tax/50:50/Section 13C/Notice 58 logic (`test_businesses_and_qpd.py`), append-only payments & revision lifecycle (`test_payments_and_revisions.py`), Excel/PDF working papers (`test_exports.py`), and security regression checks (`test_security_fixes.py`).

## 6. Engine synchronization

`phase2-backend/engine/zimra_qpd` must stay byte-for-byte synchronized with `phase1-engine/src/zimra_qpd`:

```bash
diff -ru -x "__pycache__" -x "*.pyc" phase1-engine/src/zimra_qpd phase2-backend/engine/zimra_qpd
```

## 7. API overview

### Auth (`/auth`)
- `POST /auth/register`, `POST /auth/login`, `POST /auth/mfa/login`, `POST /auth/mfa/setup`, `POST /auth/mfa/verify`, `POST /auth/mfa/disable`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/logout/all`, `GET /auth/me`
- Research study guest routes (`/auth/study-session`, `/auth/study-logout`)

### Businesses (`/businesses`)
- Multi-entity CRUD scoped strictly to `owner_id`, including `taxpayer_category`, `special_qpd_case`, `registered_with_zimra`, `notice58_trade_type`, `years_in_operation`, and `manufacturing_export_percent`.

### QPD Calculations, Payments & Revisions (`/businesses/{business_id}/qpd-calculations`)
- `POST /` — executes `zimra_qpd.calculate_qpd()` with confirmed prior-quarter carry-forwards, Section 13C cap + evidence/compliance tracking, WHT prepayments, and Notice 58 fixed obligations. Revising an active quarter atomically marks the prior run `superseded`, sets `superseded_by_id`, and carries forward confirmed payments when requested.
- `GET /` — lists calculations (supports `?status=active|superseded|voided|all&tax_year=YYYY&limit=N&offset=M`).
- `GET /{id}` — fetches calculation with nested `payments[]` ledger rows.
- `POST /{id}/confirm-payment` — records confirmed cumulative paid totals and writes balancing ledger entries.
- `POST /{id}/payments` — appends a dated USD/ZiG payment or validated reversal (`reversal <= net paid`), supporting `Idempotency-Key`, and updates `actual_usd_paid` / `actual_zig_paid`.
- `POST /{id}/void` — voids an active calculation while setting `voided_at` and preserving its audit trail and payment ledger (returns `409 Conflict` if already voided or superseded).
- `DELETE /{id}` — deletes an active calculation only when no confirmed payment or ledger entries exist (otherwise returns `409 Conflict`).

### Exports & Compliance (`/businesses/{business_id}`)
- `GET /compliance?tax_year={tax_year}` — quarter-by-quarter reconciliation derived exclusively from `active` calculations.
- `GET /export/excel?tax_year={tax_year}` — multi-sheet Excel working papers (`Read Me`, `Inputs`, `Working Papers`) with `Rule Version`, UTC timestamp, formula-injection escaping, and OOXML-safe formulas/cached values.
- `GET /export/pdf?tax_year={tax_year}` — PDF working papers with statutory schedules, TaRMS summary figures, evidence references, and ITF12C working-paper notice.
