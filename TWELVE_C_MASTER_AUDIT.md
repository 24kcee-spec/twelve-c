# TWELVE C — MASTER ENGINEERING AUDIT

> **Scope & Baseline:** Audited against the current repository state (`phase1-engine/`, `phase2-backend/`, `phase3-frontend/`, `.github/workflows/test.yml`, leaving `phase4-fiscal/` untouched).
>
> **Excluded (Already Fixed Prior to This Audit):** Registry rate override enforcement (`tax_rate`/`aids_levy_rate` ignored in favour of `tax_rules.py` / `zimraMath.ts`), `carry_confirmed_payment` calculation revision carry-forward fix, Neon/Render/asyncpg URL normalization, and legacy `Migrated confirmed payment` startup backfill.

---

## Finding 1 — Non-Atomic Active-Quarter Supersession & Missing DB Uniqueness Constraint
- **Severity:** Critical (P0)
- **Category:** Payment Ledger & Financial Integrity
- **File path:** `phase2-backend/app/crud/qpd_calculation.py`, `phase2-backend/alembic/versions/`, `phase3-frontend/src/app/api/[...path]/route.ts`, `phase3-frontend/src/lib/server/pgAdapter.ts`
- **Function / component:** `create_qpd_calculation()`, `handleRequest()` (`POST /qpd-calculations`), `pgCreateCalculationAndSupersede()`
- **What is wrong:** `create_qpd_calculation()` issues an un-locked query for active calculations, inserts a new row, and updates prior rows without `FOR UPDATE` locking or a PostgreSQL partial unique index. In `route.ts`, `dbInsertCalculation(record)` and `dbSupersedeQuarterCalculations(...)` execute as two separate autocommit queries with no transaction wrapper.
- **Why it matters:** Two concurrent calculation submissions (double-click, two browser tabs, slow network retry) can produce two simultaneous `status='active'` calculations for the same `(business_id, tax_year, quarter)`, causing ambiguous compliance status, duplicate QPD obligations, and inconsistent carry-forward totals.
- **Classification:** **Confirmed**
- **Recommended correction:** Add PostgreSQL partial unique index `(business_id, tax_year, quarter) WHERE status = 'active'` in both Alembic (`uq_qpd_calculations_one_active_per_quarter`) and `pgAdapter.ts` (`uq_app_qpd_one_active_per_quarter`, deduplicating any legacy active duplicates first), wrap revision creation + supersession inside a single DB transaction (`with_for_update()` in Phase 2, `withPgTransaction` in Phase 3), and supersede prior rows before inserting the new active row.
- **Required test:** PostgreSQL partial-unique-index enforcement test in CI; concurrent/sequential revision tests verifying at most one active calculation per `(business_id, tax_year, quarter)`.
- **Dependencies:** Alembic migration `f1a2b3c4d5e6`, `pgAdapter.ts` schema migration.
- **Risks of changing it:** Any production database that already accumulated duplicate active rows for the same business/year/quarter would fail `CREATE UNIQUE INDEX` unless the migration cleanly marks older duplicates `superseded` pointing to the newest active row first.

---

## Finding 2 — Payment Duplication Risk & Non-Atomic Reversal Validation
- **Severity:** Critical (P0)
- **Category:** Payment Ledger & Concurrency Safety
- **File path:** `phase2-backend/app/models/qpd_payment.py`, `phase2-backend/app/crud/qpd_calculation.py`, `phase3-frontend/src/app/api/[...path]/route.ts`, `phase3-frontend/src/lib/api.ts`, `phase3-frontend/src/lib/server/pgAdapter.ts`
- **Function / component:** `record_payment()`, `confirm_actual_payment()`, `handleRequest()` (`POST /payments`, `POST /confirm-payment`), `ApiClient.addPayment()`
- **What is wrong:**
  1. `POST /payments` has no `Idempotency-Key` support or DB unique constraint, so network retries or double clicks create duplicate ZIMRA remittance records.
  2. Reversal limit validation (`amount <= net_paid`) reads payments outside a row lock (`SELECT ... FOR UPDATE`), allowing two concurrent reversal requests to both pass validation and drive net paid negative.
  3. Carrying confirmed payments on revision copies rows without recording `source_payment_id`, obscuring provenance of the original remittance event, and legacy backfilled rows lack `is_date_inferred` distinction.
- **Why it matters:** Accountants rely on the payment ledger for TaRMS reconciliation. Duplicate remittances or negative net reversals break QPD balance carry-forward into Q2–Q4 and corrupt exported working papers.
- **Classification:** **Confirmed**
- **Recommended correction:** Add `idempotency_key` + partial unique index `(calculation_id, idempotency_key) WHERE idempotency_key IS NOT NULL`, `source_payment_id`, and `is_date_inferred` columns to `qpd_payments` / `app_qpd_payments`; return the existing payment idempotently when `Idempotency-Key` matches; wrap `record_payment` / `confirm_actual_payment` in transactions with `FOR UPDATE` locking on the parent calculation row; send per-submission `Idempotency-Key` from `api.ts`.
- **Required test:** Retry with same `Idempotency-Key` returns existing record without doubling `actual_*_paid`; concurrent/excess reversal rejected with `422`; carried payment retains `source_payment_id` without altering historical payment count expectations.
- **Dependencies:** Finding 1 migration `f1a2b3c4d5e6`.
- **Risks of changing it:** Existing API callers omitting `Idempotency-Key` must continue to work seamlessly (column nullable + partial index only when `IS NOT NULL`).

---

## Finding 3 — `void_calculation()` Allows Re-Voiding / Voiding Superseded Calculations & Lacks `voided_at`
- **Severity:** High (P0)
- **Category:** Payment Ledger & State Machine Integrity
- **File path:** `phase2-backend/app/crud/qpd_calculation.py`, `phase2-backend/app/api/routes/qpd.py`, `phase2-backend/app/models/qpd_calculation.py`, `phase3-frontend/src/lib/server/pgAdapter.ts`, `phase3-frontend/src/app/api/[...path]/route.ts`, `phase3-frontend/src/lib/types.ts`
- **Function / component:** `void_calculation()`, `pgVoidCalculation()`, `route.ts` (`POST /void`)
- **What is wrong:** Calling `/void` succeeds on an already-voided or already-superseded calculation (silently overwriting `superseded` -> `voided` and breaking the audit trail), and `QpdCalculation` has no `voided_at` timestamp (despite `phase2-backend/README.md` already claiming `voided_at` existed).
- **Why it matters:** Audit trails require explicit, immutable state transitions (`active -> voided` only; `superseded -> voided` or `voided -> voided` must be rejected) and an accurate `voided_at` timestamp while leaving historical `payments` intact.
- **Classification:** **Confirmed**
- **Recommended correction:** Add `voided_at` (`DateTime(timezone=True)` / `TIMESTAMPTZ`) to both DB models and schemas; lock row and enforce `status == 'active'` -> else raise `409 Conflict`; never delete `payments` on void.
- **Required test:** Voiding an unpaid or paid active calculation sets `status='voided'` and `voided_at`, preserves payment history, and subsequent void attempts or voiding a `superseded` calculation return `409`.
- **Dependencies:** Alembic migration `f1a2b3c4d5e6`, `pgAdapter.ts`.
- **Risks of changing it:** Low; clients expecting 200 on repeated void calls now receive semantic 409 Conflict.

---

## Finding 4 — Section 13C `sports_exchange_rate_source` Ellipsis Sentinel Bypass
- **Severity:** High (P1)
- **Category:** Tax Engine & Evidence Validation
- **File path:** `phase1-engine/src/zimra_qpd/calculator.py`, `phase2-backend/engine/zimra_qpd/calculator.py`, `phase3-frontend/src/lib/zimraMath.ts`
- **Function / component:** `calculate_qpd()`, `validateAndCapSection13C()`
- **What is wrong:** `calculator.py:370` transforms `data.sports_exchange_rate_source is None` into Ellipsis (`...`), which instructs `section13c.py:117` (`exchange_rate_source is not ...`) to skip validating that an exchange-rate source was supplied when ZiG Section 13C expenditure is claimed. `zimraMath.ts:210` mirrors the same bypass when `sports_exchange_rate_source === undefined`.
- **Why it matters:** When claiming Section 13C expenditure in ZiG, the US$10,000 cap depends on the conversion rate source. Passing `null`/`None` or omitting the field in the API silently bypassed mandatory evidence validation while only empty string `""` was rejected.
- **Classification:** **Confirmed**
- **Recommended correction:** Pass `data.sports_exchange_rate_source` directly from `calculator.py` (removing the `...` sentinel conversion) and require a non-empty `sports_exchange_rate_source` in both `section13c.py` and `zimraMath.ts` whenever `spend_zig > 0`. Update existing test fixtures that claim ZiG Section 13C spend to include an explicit rate source, and add negative tests for omitted/`None`/`""` rate sources.
- **Required test:** `test_section13c.py`, `test_calculator.py`, `zimraMath.test.ts`, and `engineParity.test.ts` verifying rejection of omitted, `None`, and blank `sports_exchange_rate_source` when `spend_zig > 0`.
- **Dependencies:** Engine parity sync (`phase1-engine` <-> `phase2-backend` <-> `zimraMath.ts`).
- **Risks of changing it:** Legacy API callers submitting ZiG Section 13C claims without an exchange-rate source will now correctly receive a `422` validation error instead of silently proceeding.

---

## Finding 5 — `rolling_estimate.py` Lacks Non-Finite & Boolean Input Guards
- **Severity:** Medium (P1)
- **Category:** Tax Engine Input Validation
- **File path:** `phase1-engine/src/zimra_qpd/rolling_estimate.py`, `phase2-backend/engine/zimra_qpd/rolling_estimate.py`
- **Function / component:** `_d()`, `window_for_quarter()`, `rolling_annual_estimate()`
- **What is wrong:** Unlike `calculator.py` and `section13c.py`, `rolling_estimate.py` accepts `bool`, `NaN`, `Infinity`, and malformed strings without raising clear `ValueError` exceptions (`Decimal("nan")`, `True + True` evaluates silently, and `window_for_quarter([1,2,3], True)` resolves quarter `1`).
- **Why it matters:** Inconsistent validation across Phase 1 modules lets `NaN`/`Infinity`/`bool` corrupt annualized sales before entering `calculate_qpd()`.
- **Classification:** **Confirmed**
- **Recommended correction:** Mirror `_d()` from `section13c.py` (`bool` check, `InvalidOperation` catch, `d.is_finite()` check) and validate `one_off` finite, `quarter` not `bool` in `window_for_quarter()`, syncing identically to `phase2-backend/engine/zimra_qpd/rolling_estimate.py`.
- **Required test:** `test_rolling_estimate.py` asserting `ValueError` for `NaN`, `Infinity`, and `bool` inputs on both `window_for_quarter` and `rolling_annual_estimate`.
- **Dependencies:** Phase 1/Phase 2 engine parity test.
- **Risks of changing it:** None; rejects invalid numeric/boolean inputs cleanly.

---

## Finding 6 — Engine Parity Suite Covers Only 6 Fixed Vectors & Misses Schedule/Balance Fields
- **Severity:** Medium (P1)
- **Category:** Tax Engine Verification
- **File path:** `phase3-frontend/src/lib/engineParity.test.ts`
- **Function / component:** `SCENARIOS`, parity assertions
- **What is wrong:** `engineParity.test.ts` previously tested only 6 scenarios and did not compare schedule instalment rows (`usd`, `zig`, `income_tax_usd`, `aids_levy_usd`, `return_date`, `usd_balance`, `zig_balance`), `sports_credit_added_to_assessed_loss_*`, `income_tax_before_credits_*`, or `quarter_percentage` field-by-field.
- **Why it matters:** Subtle rounding or schedule-line differences between Python (`calculator.py`) and TypeScript (`zimraMath.ts`) could go undetected.
- **Classification:** **Confirmed**
- **Recommended correction:** Expand `engineParity.test.ts` to 20+ comprehensive scenarios (various taxpayer categories including BOOT/BOT, manufacturing exporter tiers, licensed investor holiday, SEZ, Notice 58 trade types, Section 13C assessed loss / carry-forward / multi-year, Q1–Q4, 50:50 threshold boundary, zero income, credit exhaustion) and compare every scalar and schedule-line field with tight tolerance (`<= 0.01`).
- **Required test:** `npx tsx --test phase3-frontend/src/lib/engineParity.test.ts`.
- **Dependencies:** Local `python3` runtime.
- **Risks of changing it:** None.

---

## Finding 7 — Concurrent Startup Migration Race & Missing Real-PostgreSQL CI Verification
- **Severity:** High (P0)
- **Category:** Database, Migrations & DevOps
- **File path:** `phase2-backend/Dockerfile`, `phase2-backend/scripts/`, `.github/workflows/test.yml`
- **Function / component:** Docker `CMD`, GitHub Actions `phase2-backend` job
- **What is wrong:**
  1. `phase2-backend/Dockerfile:21` runs `alembic upgrade head && exec uvicorn ...` directly at container startup. When multiple instances roll out concurrently against Neon PostgreSQL, simultaneous `alembic upgrade head` executions race on DDL and `alembic_version`.
  2. There is no pre-migration validation that `MFA_ENCRYPTION_KEY` is configured in production before booting.
  3. `.github/workflows/test.yml` only tests SQLite metadata creation + `alembic heads` string check; it never executes the 12+ Alembic migrations or partial unique indexes against real PostgreSQL.
- **Why it matters:** Concurrent container restarts during Render deploys risk migration lock failures or corrupted states, and PostgreSQL-specific SQL (e.g. `postgresql_where` partial indexes, `UUID`, timezone-aware columns) is never validated before deploy.
- **Classification:** **Confirmed**
- **Recommended correction:** Create `phase2-backend/scripts/run_migrations.py` acquiring a PostgreSQL session advisory lock (`pg_advisory_lock(742026012)`), verifying `MFA_ENCRYPTION_KEY` in production, running `alembic upgrade head`, and releasing the lock cleanly before Uvicorn starts. Add a `postgres:16` service job in `.github/workflows/test.yml` that runs the full Alembic upgrade chain and tests partial unique constraints.
- **Required test:** `postgres-migrations` CI job against `postgres:16`.
- **Dependencies:** `psycopg` / SQLAlchemy sync engine URL normalization in `run_migrations.py`.
- **Risks of changing it:** Advisory lock requires DB connectivity at startup; bounded timeout/retry prevents indefinite hangs.

---

## Finding 8 — Silent Email Delivery Failures on Registration, Resend & Password Reset
- **Severity:** High (P0)
- **Category:** Authentication & Email Reliability
- **File path:** `phase2-backend/app/api/routes/auth.py`, `phase3-frontend/src/app/api/[...path]/route.ts`
- **Function / component:** `register()`, `resend_verification()`, `forgot_password()`, `route.ts` equivalent handlers
- **What is wrong:** Both `auth.py` and `route.ts` discard the boolean/`{ ok }` return value of `send_verification_email` / `send_password_reset_email` / `sendCodeEmail`. If Brevo rejects or times out, registration returns `201` for an unverified account whose OTP email was never delivered, and resend/forgot-password return `200` claiming a code is on its way.
- **Why it matters:** Users get locked out unable to verify or recover their accounts with no error surfaced and no ability to re-register the email cleanly.
- **Classification:** **Confirmed**
- **Recommended correction:** When email delivery fails (`sent is False` in Phase 2 preserving existing `None`-returning test mocks, or `!emailRes.ok` in Phase 3), roll back/clean up the newly created unverified user during registration and return `503 Service Unavailable`; return `503` on resend/reset when Brevo fails to deliver. Never log OTP codes or secrets.
- **Required test:** Unit/route tests mocking Brevo failure returning HTTP `503` and permitting registration retry.
- **Dependencies:** None.
- **Risks of changing it:** Test mocks that return `None` in `phase2-backend/tests/conftest.py` must continue to succeed (`sent is False` check).

---

## Finding 9 — Missing Rate Limiting on Standalone Next.js Auth Endpoints & Unconfigured Shared Storage in SlowAPI
- **Severity:** High (P1)
- **Category:** Application Security & Abuse Protection
- **File path:** `phase2-backend/app/core/limiter.py`, `phase2-backend/app/config.py`, `phase3-frontend/src/app/api/[...path]/route.ts`, `phase3-frontend/src/lib/server/auth.ts`
- **Function / component:** `limiter`, `handleRequest()` (`/auth/login`, `/auth/register`, `/auth/verify-email`, `/auth/resend-verification`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/mfa/login`)
- **What is wrong:**
  1. In standalone Next.js mode (`route.ts`), auth endpoints have zero request rate limiting beyond 5-attempt OTP counters, leaving `/auth/login`, `/auth/register`, `/auth/mfa/login`, and email triggers exposed to brute force / flooding.
  2. Phase 2 `limiter.py` hardcodes SlowAPI in-memory storage instead of reading an optional shared Redis/Memcached `RATE_LIMIT_STORAGE_URL`.
- **Why it matters:** Without rate limiting and shared limit storage across multi-instance deployments, credential stuffing and email flooding degrade availability and weaken OTP/password security.
- **Classification:** **Confirmed**
- **Recommended correction:** Add `rate_limit_storage_url` to Phase 2 `Settings` and pass `storage_uri=settings.rate_limit_storage_url or "memory://"` to `Limiter`. Implement bounded sliding-window rate limiting on Phase 3 `/auth/*` sensitive endpoints (IP + email/target key) returning `429` + `Retry-After`.
- **Required test:** `securityHardening.test.ts` verifying 429 after threshold on auth routes; Phase 2 settings check for `rate_limit_storage_url`.
- **Dependencies:** None.
- **Risks of changing it:** Ensure test suites that run multiple auth calls across unique emails don't collide on a shared test IP unless distinct IPs or high per-route budgets are used cleanly.

---

## Finding 10 — TinyFish In-Memory Quota, Permissive DNS Catch, Redirect SSRF & Fragile FX Regex
- **Severity:** High (P1)
- **Category:** Plugins, External Requests & SSRF Defense
- **File path:** `phase3-frontend/src/lib/server/plugins.ts`, `phase3-frontend/src/app/dashboard/[businessId]/new/page.tsx`
- **Function / component:** `enforceTinyFishQuota()`, `assertPublicDnsResolution()`, `fetchJsonSafe()`, `handleFetchRbzRate()`
- **What is wrong:**
  1. `enforceTinyFishQuota()` tracks daily/hourly runs in a process-local `Map`, bypassing limits across serverless Vercel instances.
  2. `assertPublicDnsResolution()` catches non-explicit errors and continues, failing open on unexpected DNS resolution errors.
  3. `fetchJsonSafe()` follows default `fetch` redirects (`redirect: "follow"`), allowing an external allowlisted URL to 302-redirect into an internal/private metadata IP.
  4. `new/page.tsx:268` uses `/\b(\d{1,3}(?:\.\d{1,4})?)\b/`, which captures arbitrary dates/day numbers (e.g. `10` from `10 Dec 2026`) before the decimal FX rate (`26.8000`).
- **Why it matters:** SSRF redirect bypass and fail-open DNS violate security boundaries; cross-instance quota bypass risks unbounded TinyFish spend; matching a date day number as the exchange rate miscalculates QPD tax liability.
- **Classification:** **Confirmed**
- **Recommended correction:** Add `app_tinyfish_usage` table in `pgAdapter.ts` for atomic PostgreSQL quota tracking (with memory fallback when PG is unavailable); fail closed on DNS lookup failures in `assertPublicDnsResolution()`; set `redirect: "manual"` and reject 3xx in `fetchJsonSafe()`; extract RBZ rate parser into a unit-tested pure helper prioritizing rate-labelled / decimal numbers over bare integers.
- **Required test:** `securityHardening.test.ts` testing 3xx rejection, DNS failure fail-closed, quota enforcement, and FX regex extraction on realistic RBZ strings containing dates.
- **Dependencies:** `pgAdapter.ts` schema (`app_tinyfish_usage`).
- **Risks of changing it:** External endpoints returning HTTP 301/302 (e.g. `http://` -> `https://` redirect) must be configured directly as canonical `https://` URLs.

---

## Finding 11 — Unfiltered/Unpaginated Calculation Listing & Hardcoded `2026` Business Validation
- **Severity:** Medium (P1)
- **Category:** Performance, Scalability & Tax-Year Hygiene
- **File path:** `phase2-backend/app/crud/qpd_calculation.py`, `phase2-backend/app/api/routes/qpd.py`, `phase2-backend/app/crud/business.py`, `phase2-backend/app/schemas/business.py`, `phase3-frontend/src/app/api/[...path]/route.ts`, `phase3-frontend/src/lib/server/pgAdapter.ts`
- **Function / component:** `list_calculations()`, `GET /qpd-calculations`, `business` create/update profile validation
- **What is wrong:** `GET /businesses/{id}/qpd-calculations` ignores query filters (`status`, `tax_year`, `limit`, `offset`) and always dumps the full calculation history for a business (contradicting `phase2-backend/README.md`). Meanwhile, business creation/update hardcodes `tax_year=2026` instead of resolving dynamically from approved registry years.
- **Why it matters:** Long-lived businesses accumulate dozens of QPD revisions and multi-year records; fetching unpaginated histories slows dashboard loading. Hardcoding `2026` breaks clean rollout of future tax years.
- **Classification:** **Confirmed**
- **Recommended correction:** Add backward-compatible optional `?status=active|superseded|voided|all`, `?tax_year=`, `?limit=`, `?offset=` filtering to both Phase 2 and Phase 3 `GET /qpd-calculations`, and replace hardcoded `2026` with dynamic `default_tax_year()` / `defaultTaxYear()` derived from `TAX_RULE_REGISTRY`.
- **Required test:** `paymentsRevisions.test.ts` and `test_payments_and_revisions.py` verifying status, tax_year, and limit/offset filtering while preserving default unfiltered array response for existing clients.
- **Dependencies:** None.
- **Risks of changing it:** Returning a plain JSON array (rather than wrapping in an envelope object) preserves 100% backward compatibility with all existing frontend callers and tests.

---

## Finding 12 — Spreadsheet Formula Injection Risk, Notice 58 XLSX Divergence & PDF Ledger Detail
- **Severity:** High (P1)
- **Category:** Exports & Working Papers
- **File path:** `phase1-engine/src/zimra_qpd/xlsx_export.py`, `phase2-backend/engine/zimra_qpd/xlsx_export.py`, `phase3-frontend/src/lib/server/exports.ts`
- **Function / component:** `_set()`, `_working_papers_sheet()`, `buildWorkingPapersWorkbook()`, `buildWorkingPapersPdf()`
- **What is wrong:**
  1. Neither Python `xlsx_export.py` nor TypeScript `exports.ts` neutralizes untrusted business names / payment references starting with `=`, `+`, `-`, `@`, `\t`, `\r` when writing spreadsheet string cells (spreadsheet formula injection / CSV-Excel DDE risk).
  2. Python `xlsx_export.py` applies profit-tax Excel formulas even when `rule_mode == "notice58_fixed_quarterly"`, diverging from TypeScript `exports.ts` which correctly branches formulas for Notice 58.
  3. Phase 3 server-side PDF (`buildWorkingPapersPdf`) lacks per-quarter dated payment/reversal ledger detail and `Page X of Y` footers.
- **Why it matters:** Exporting a business named `=HYPERLINK(...)` or `+cmd|...` executes formulas in Excel; Notice 58 Excel working papers must accurately reflect fixed quarterly obligations rather than taxable-profit formulas; accountants reviewing PDFs need page counts and full payment/reversal trace.
- **Classification:** **Confirmed**
- **Recommended correction:** Prefix-escape untrusted strings beginning with formula trigger characters (`'=`, `'+`, `'-`, `'@`) in both Python and TypeScript XLSX writers; align `xlsx_export.py` Notice 58 working-paper rows/formulas with `exports.ts`; add payment-ledger summary rows and `Page X of Y` footer to `buildWorkingPapersPdf()`.
- **Required test:** `exports.test.ts` testing formula-injection neutralization, Notice 58 workbook content, payment/reversal rows in PDF, and `Page X of Y` footers.
- **Dependencies:** Engine sync between `phase1-engine` and `phase2-backend`.
- **Risks of changing it:** None; safe text prefixing preserves visual string readability while preventing Excel formula execution.

---

## Finding 13 — Documentation Drift in `phase2-backend/README.md`
- **Severity:** Low (P2)
- **Category:** Documentation & Maintainability
- **File path:** `phase2-backend/README.md`
- **Function / component:** API / Migration contract table
- **What is wrong:** `README.md` references `/compliance/{tax_year}` and `/exports/working-papers/{tax_year}.xlsx`, whereas actual FastAPI routes are `/compliance?tax_year=` and `/export/excel?tax_year=` (with `/export/pdf`).
- **Why it matters:** Misleads operators and integrators debugging Render / FastAPI endpoints.
- **Classification:** **Confirmed**
- **Recommended correction:** Align route paths, query filters (`?status=&tax_year=&limit=&offset=`), `voided_at`, `idempotency_key`, and migration runner instructions in `phase2-backend/README.md` with the implemented code.
- **Required test:** Manual doc-to-route verification.
- **Dependencies:** Findings 1–3, 11.
- **Risks of changing it:** None.

---

## Finding 14 — Floating-Point (`DOUBLE PRECISION` / `Float`) Financial Columns & Cascade Retention Policy
- **Severity:** Medium (P2 — Roadmap / Architectural Recommendation)
- **Category:** Money Precision & Financial Retention
- **File path:** `phase2-backend/app/models/{qpd_calculation,qpd_payment,business}.py`, `phase3-frontend/src/lib/server/pgAdapter.ts`
- **Function / component:** ORM & DDL column definitions (`actual_usd_paid`, `actual_zig_paid`, `amount`, `default_exchange_rate`); `ForeignKey(..., ondelete="CASCADE")` on financial tables
- **What is wrong:** Calculations execute in exact 50-digit `Decimal` in Python (and `roundHalfUpCents` in TS), but persisted payment `amount`, `actual_usd_paid`, and `actual_zig_paid` columns currently use SQL `Float` / `DOUBLE PRECISION`. Additionally, `User -> Business -> QpdCalculation -> QpdPayment` uses `ON DELETE CASCADE`, allowing account deletion to physically remove financial history (even though single-calculation `DELETE` already enforces `409`).
- **Why it matters:** While binary IEEE-754 floats preserve exact 2-decimal cent values up to `$10^13`, strict accounting databases prefer `NUMERIC(14, 2)` to guarantee decimal exactness at the storage engine level, and long-term compliance often benefits from soft-archival instead of hard-deleting businesses with historical confirmed payments.
- **Classification:** **Recommendation (Conditional on maintenance window)**
- **Recommended correction:** Keep all arithmetic Decimal-quantized to 2 d.p. now, and schedule a verified two-step maintenance migration to `NUMERIC(14, 2)` (with before/after sum reconciliation assertions) plus an explicit archive/soft-delete flag for businesses holding confirmed tax payments (preserving existing `DELETE /businesses/{id}` / `DELETE /auth/me` contract tests until product sign-off).
- **Required test:** Before-and-after SQL `SUM(amount)` reconciliation script on a staging snapshot before altering column types in production.
- **Dependencies:** Coordinated Neon staging rehearsal.
- **Risks of changing it:** Changing column types from `DOUBLE PRECISION` to `NUMERIC(14,2)` acquires an `ACCESS EXCLUSIVE` lock on `qpd_payments` / `qpd_calculations` and changes existing cascade-delete test expectations if deletion is blocked without updating user account lifecycle rules.

---

## Finding 15 — Monitoring, Structured Request Correlation & Disaster Recovery Runbook
- **Severity:** Medium (P2 — Operational Recommendation)
- **Category:** Production Operations & Observability
- **File path:** `phase2-backend/app/main.py`, `phase3-frontend/src/app/api/[...path]/route.ts`, `TWELVE_C_TEST_MATRIX.md`
- **Function / component:** `CatchAllMiddleware`, `dispatchRequest()`, `/health`
- **What is wrong:** Errors log without request correlation IDs, `/health` does not report deployment/engine/rule-version metadata, and no formal failed-migration / compromised-session recovery procedure is bundled in docs.
- **Why it matters:** Correlation IDs and rule/engine version headers accelerate incident triage on Vercel/Render without exposing PII or secrets.
- **Classification:** **Recommendation + Safe Enhancement**
- **Recommended correction:** Expose safe non-secret `engine_version` / `supported_tax_years` in `/health` and attach an `X-Request-ID` header + structured operational log context without ever logging passwords, OTPs, JWTs, or database strings. Document recovery procedures in `TWELVE_C_ARCHITECTURE.md` / handover notes.
- **Required test:** `/health` response & header check.
- **Dependencies:** None.
- **Risks of changing it:** Minimal; strictly additive metadata.


---

# Current-state validation addendum — 21 December 2026

This addendum supersedes stale classifications where the original findings describe code that has since changed. Historical findings are retained for traceability; they are not automatically a statement of the current defect state.

## Historical findings: present disposition

| Finding | Current disposition | Evidence / remaining caveat |
|---|---|---|
| 1 — Active-quarter supersession and uniqueness | Implemented; PostgreSQL CI verification passed. | Current Phase 2/Phase 3 implementations use atomic revision paths and partial unique constraints. PostgreSQL 16 migration/constraint job passed on the Dec 21 runs. |
| 2 — Payment idempotency, reversal locking and lineage | Core safeguards present; a stale response defect was found and corrected. | Idempotency keys, parent-row locking, reversal validation and lineage fields are present. See PAY-01 below. |
| 3 — Void state and voided_at | Implemented in current code. | Current tests cover active-only voiding, timestamping, repeated-void rejection and retained history. |
| 4 — Section 13C ZiG exchange-rate evidence | Implemented in current engine. | Missing/blank source is rejected when ZiG Section 13C spend is claimed. |
| 5 — Rolling-estimate numeric validation | Implemented in current engine. | Boolean and non-finite values are rejected; Phase 1/2 engine copies are included in parity CI. |
| 6 — Engine parity coverage | Expanded. | Current parity suite has 20+ scenarios and compares material result/schedule fields; CI engine-parity job passed. |
| 7 — Migration race and PostgreSQL CI | Implemented and exercised in CI. | Startup migration runner uses an advisory lock; CI runs PostgreSQL 16 migrations and constraint checks. This is not a full live-Neon workflow test. |
| 8 — Email provider failures | Corrective code and route tests are present. | Actual Brevo delivery was not tested during this pass. |
| 9 — Rate-limiting deployment state | Partly resolved; runtime configuration remains to be verified. | Phase 2 reads RATE_LIMIT_STORAGE_URL and otherwise falls back to memory. Phase 3 standalone limiter still uses process-local Map. Vercel metadata showed NEXT_PUBLIC_API_URL but its value was not retrieved, and the separate backend's shared-store setting was not inspected. |
| 10 — TinyFish quota, DNS/redirect and FX parser | Corrective implementation is present. | PostgreSQL-backed quota path, fail-closed DNS, manual redirect rejection and parser tests exist. No external scale/abuse test was performed. |
| 11 — Calculation history and tax-year default | Implemented in current code. | Filters/pagination and registry-based year handling are present. |
| 12 — Export security and output handling | Substantial implementation present; production-file reconciliation remains open. | Formula-injection protection and export tests exist. A current production XLSX/PDF pair was not downloaded and reconciled here. |
| 13–15 — Presentation, operational metadata and precision | Mixed / separate assessment required. | Payment wording has been improved. Float-to-NUMERIC migration remains deliberately deferred pending data inventory, reconciliation and rollback planning. |

## New payment finding: PAY-01 — stale payment relationship in the confirmation response

**Severity:** High (P1).

The backend quick-total confirmation path committed adjustment rows and updated the calculation's paid totals. However, the route had loaded the calculation and its payments relationship before the write. The ORM identity map could return that already-loaded empty collection after commit. The immediate API response could therefore show a paid total but an empty ledger; a later request could show the committed adjustment. This matches the earlier observation that the quick form updated the paid figure while the ledger initially showed zero.

**Correction:** The Phase 2 CRUD function now explicitly refreshes the payments relationship after commit before returning the updated calculation.

**Regression coverage:** The new Phase 2 reconciliation test checks that the immediate response contains the adjustment row, that repeating the same total does not append another adjustment, and that a QPD3 payment reduces the QPD4 cumulative balance. Phase 3 standalone tests cover the same aggregate-confirmation retry and QPD3-to-QPD4 path. The Phase 2 CI job passed after the refresh fix on run 50758112963.

## Aggregate payment reconciliation versus itemised remittance: earlier diagnosis corrected

The interface contains two separate operations:

1. **Quarter-total reconciliation:** user enters the total already remitted for the quarter. The API adds or reverses only the difference between that total and the current ledger net.
2. **Itemised payment entry:** user adds a distinct dated remittance with its own currency, amount, payment reference and evidence reference.

The previous browser test entered USD 10 via the first workflow and then another USD 10 via the second. Those are two separate commands, so USD 20 was the consistent ledger result if both represented different remittances. The actual defect was that the UI did not adequately explain the difference and could lead to duplicate entry of one real remittance.

**Correction:** PaymentTracker now labels the first operation as total reconciliation, explains that it expects the total already remitted (not a fresh transaction), warns not to enter the same remittance in both places, and labels the second section as an itemised ledger. Synthetic rows are now labelled “Quick total reconciliation adjustment” in both backend modes.

## QPD3-to-QPD4 carry-forward: initial defect suspicion was a false positive

The old live example had USD 12,231.25 annual USD tax and QPD4 due of USD 12,211.25 after two distinct USD 10 ledger entries (one aggregate adjustment and one itemised remittance). The QPD4 amount was exactly the cumulative annual target less USD 20; it was not a fresh Q4 instalment and did not ignore QPD3 payments.

New tests now exercise QPD3-to-QPD4 in both Phase 2 and standalone Phase 3. No cumulative-calculation logic was changed for this false alarm.

## Tax-law checks completed in this pass

- Income Tax Act section 72(7) sets 10%, 25%, 30% and 35% provisional-tax instalments payable by 25 March, 25 June, 25 September and 20 December.
- ZIMRA Public Notice 53, reflecting the SI 81 of 2025 return-date separation, lists QPD return dates of 20 March, 20 June, 20 September and 15 December. Return deadlines and payment deadlines must remain separate in the product.
- Section 72(10) treats a deficit against the applicable QPD percentage of tax actually due as unpaid provisional tax after the relevant date. Section 72(11) permits the Commissioner-General to waive all or part of section 71(2) interest in specified circumstances, including underestimation by not more than 10% or another sufficient cause. It is not a universal 90%/95% safe harbour or fixed 100% shortfall penalty.
- ZIMRA's tax-rate page lists 25% for individual trade/investment income and 25% for companies/trusts; the 3% AIDS levy is based on tax chargeable. The 25% individual_trade entry is therefore not, by itself, an error. Progressive PAYE bands apply to employment remuneration and must not be confused with trade/investment income.
- The 2026 registry contains only 2025 and 2026. It correctly refuses 2027 calculations until the enacted law and year-specific QPD rules have been verified. A Finance Bill must not be treated as an enacted Act.
- Finance Act No. 7 of 2025 inserted Section 13C with effect from 1 January 2026. The current engine checks the main claimant, eligibility, qualifying programme/academy, evidence, current-year expenditure, cap and carry-forward rules. Supporting registration/evidence fields are user-entered declarations/references; Twelve C does not query or independently certify SRC, NSSA or ZIMRA records.

Detailed rule and source mapping is recorded in TWELVE_C_STATUTORY_REGISTER_2026.md.

## Remaining matters not to represent as complete

- Confirm the actual production API mode and shared rate-limit store without exposing environment values.
- Complete an isolated authenticated QPD1–QPD4 workflow after the latest deployment, including distinct payments, total reconciliation, repeated save, reversal and revision.
- Download and reconcile current production PDF and Excel outputs against the saved calculation.
- Complete line-by-line legal verification of every enabled taxpayer category, allowance, withholding-tax credit, capital allowance, election and special QPD regime.
- Verify production account ownership boundaries, provider configuration, logs, retention and rate limiting.
- Assess Float-to-NUMERIC conversion separately with a data inventory, before/after totals and rollback plan.
- Do not clean old Study Mode test records unless their synthetic-only ownership boundary is proved.
- Do not add speculative 2027 tax rules.


---

## Final execution update — 21 December 2026

### PAY-01 follow-through
The stale payment relationship correction is now included in the verified application release. The Phase 2 aggregate confirmation endpoint refreshes the payment relationship after commit; regression coverage confirms the response returns the committed adjustment row and repeated entry of the same total does not append a second delta.

### PDF summary feedback
The quarter-summary PDF helper calls jsPDF.save() synchronously. The previous dashboard button did not expose a success or error message, making it unclear whether the browser had received a download request. The dashboard now catches synchronous generation errors and shows “PDF download requested. Check your browser downloads.” after the save request is issued. This does not detect whether a browser subsequently blocks or cancels the download.

### Production topology confirmed
The live /api/health payload is the Phase 2 FastAPI health response shape. The Phase 3 standalone health fallback additionally returns a storage field, which is absent from the live proxy response. Combined with the configured NEXT_PUBLIC_API_URL metadata and the route's proxy mapping, this confirms the production core API uses Phase 2 Proxy Mode. The backend target URL was not retrieved.

The Phase 2 shared rate-limit backend remains unverified because the Render-side RATE_LIMIT_STORAGE_URL setting was not available for inspection. The Phase 3 in-memory limiter is not the production core API limiter in the observed Proxy Mode.

### Verified release
Application-code commit: 1b4539f169ba7f5b0688bafe111965211fe91cd2.

- GitHub Actions run 50759304865: all four jobs passed.
- Vercel deployment dpl_6J7EnhaQDjaMCxmnU1FHsrf7jKvq: READY, production aliases include twelve-c.vercel.app.
- Read-only production routes /, /study, /learn, /tutorial, /legal/privacy-policy and /api/health: HTTP 200.

The dashboard PDF click path was verified by source inspection and CI; it was not invoked on an authenticated production account. No live payment, account, Study Mode session or user financial record was modified during the final read-only production check.