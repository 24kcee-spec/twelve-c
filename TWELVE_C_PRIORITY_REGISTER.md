# TWELVE C — PRIORITY ACTION REGISTER

| ID | Priority | Title | Finding Refs | Dependencies | Acceptance Criteria |
|---|---|---|---|---|---|
| **PR-01** | **P0** | Atomic Quarter Revision & Single-Active DB Constraint | Audit #1 | Alembic migration `f1a2b3c4d5e6`, `pgAdapter.ts` DDL | Partial unique index `(business_id, tax_year, quarter) WHERE status='active'` enforced in PostgreSQL (`qpd_calculations` & `app_qpd_calculations`); revision + supersession run inside a single locked DB transaction; duplicate-active test passes on PostgreSQL. |
| **PR-02** | **P0** | Payment Ledger Idempotency, Row-Locked Reversals & Lineage | Audit #2 | PR-01 migration `f1a2b3c4d5e6`, `api.ts` | `idempotency_key` + partial unique index `(calculation_id, idempotency_key)` prevents duplicate remittances on double-click/retry; reversal checks run under `FOR UPDATE` / PG transaction; carried payments record `source_payment_id` and migrated entries mark `is_date_inferred=true`. |
| **PR-03** | **P0** | Strict Calculation Void State Machine & `voided_at` | Audit #3 | PR-01 migration `f1a2b3c4d5e6` | Voiding allowed only from `status='active'`; returns `409 Conflict` when targeting `superseded` or `voided`; sets `voided_at`; preserves all quarter payment records intact. |
| **PR-04** | **P0** | Safe Concurrent Production Migrations & Real-PG CI | Audit #7 | `run_migrations.py`, `Dockerfile`, `.github/workflows/test.yml` | Container boot runs `scripts/run_migrations.py` with PostgreSQL `pg_advisory_lock` + `MFA_ENCRYPTION_KEY` preflight; GitHub Actions runs full `alembic upgrade head` and constraint verification against `postgres:16`. |
| **PR-05** | **P0** | Fail-Closed Email Delivery Handling | Audit #8 | Brevo integration in `auth.py` & `route.ts` | When email provider returns failure (`False` / `!ok`), registration cleans up/rolls back unverified user and returns `503` (never pretending code was sent); resend/reset return `503`; existing `None`-returning test mocks remain compatible. |
| **PR-06** | **P1** | Close Section 13C `sports_exchange_rate_source` Bypass | Audit #4 | Engine parity (`calculator.py`, `section13c.py`, `zimraMath.ts`) | `calculate_qpd` / `calculateQpd` require non-empty `sports_exchange_rate_source` whenever `sports_expenditure_credit_zig > 0` across Python and TypeScript; omitted/`None`/`""` raise `ValueError`. |
| **PR-07** | **P1** | Harden `rolling_estimate.py` Input Validation | Audit #5 | Engine parity sync | `rolling_estimate.py` rejects `bool`, `NaN`, `Infinity`, and unparseable numbers consistently with `calculator.py`; synced byte-for-byte to `phase2-backend/engine/zimra_qpd/`. |
| **PR-08** | **P1** | Expand Engine Parity Test Suite (20+ Vectors, Full Field Check) | Audit #6 | PR-06, PR-07 | `engineParity.test.ts` checks 20+ diverse taxpayer/13C/Notice58/Q1–Q4/boundary scenarios against `phase1-engine`, verifying every scalar field and every schedule line within `0.01`. |
| **PR-09** | **P1** | Shared-Ready Auth Rate Limiting (Phase 2 & Phase 3) | Audit #9 | None | Phase 2 SlowAPI supports `RATE_LIMIT_STORAGE_URL`; Phase 3 standalone `/api/auth/*` endpoints enforce sliding-window throttling returning `429` + `Retry-After`. |
| **PR-10** | **P1** | TinyFish Quota Persistence, Redirect SSRF Guard & FX Parser Fix | Audit #10 | `pgAdapter.ts` (`app_tinyfish_usage`) | Quota uses PostgreSQL `app_tinyfish_usage` when DB is active; `assertPublicDnsResolution` fails closed on DNS failures; `fetchJsonSafe` blocks 3xx redirects (`redirect: "manual"`); `extractRbzExchangeRate` avoids matching calendar dates before FX decimals. |
| **PR-11** | **P1** | Paginated/Filtered Calculation History & Dynamic Default Tax Year | Audit #11 | PR-01 | `GET /qpd-calculations` accepts `?status=`, `?tax_year=`, `?limit=`, `?offset=`; business profile validation derives default year from `TAX_RULE_REGISTRY` instead of literal `2026`. |
| **PR-12** | **P1** | Export Security (Formula Injection), Notice 58 XLSX Parity & PDF Ledger | Audit #12 | `xlsx_export.py` sync, `exports.ts` | Untrusted text cells starting with `=`, `+`, `-`, `@`, `\t`, `\r` are escaped; Python XLSX matches TS Notice 58 formula branching; server PDF includes per-quarter payment ledger summary + `Page X of Y` footers. |
| **PR-13** | **P2** | Payment Inferred-Date UI Badge, Voided Timestamp & README Sync | Audit #3, #13 | PR-02, PR-03 | `PaymentTracker.tsx` marks migrated inferred-date entries clearly for user review and displays `voided_at`; `phase2-backend/README.md` route paths & fields match code accurately. |
| **PR-14** | **P2** | Operational Health Metadata & Request Correlation Headers | Audit #15 | None | `/health` exposes safe engine/rule version metadata; API responses include `X-Request-ID` correlation header; recovery checklist documented. |
| **PR-15** | **P2/P3** | `NUMERIC(14,2)` Storage Migration & Business Soft-Archive Policy | Audit #14 | Staging snapshot & maintenance window | Planned schema evolution converting `Float`/`DOUBLE PRECISION` monetary columns to `NUMERIC(14,2)` with before/after SQL sum reconciliation and archival guard for businesses with confirmed ZIMRA payments. |


---

## Current status update — 21 December 2026

The table above records the original work items. This table is the current working disposition. “Implemented” does not mean every production runtime setting has been independently confirmed.

| ID | Current disposition | Evidence / next action |
|---|---|---|
| PR-01 | Implemented / CI verified | Atomic quarter revisions and single-active partial indexes; PostgreSQL 16 migration/constraint CI passed. |
| PR-02 | Core safeguards implemented; response defect corrected | Idempotency, row locking, reversal controls and lineage exist. Stale payments relationship after total reconciliation fixed in b156d27; Phase 2 backend CI passed after the fix. |
| PR-03 | Implemented | Active-only void state, voided_at and history retention are present. |
| PR-04 | Implemented / CI verified | Advisory-locked migrations and PostgreSQL 16 verification. |
| PR-05 | Implemented in source/tests; provider not tested | Code handles delivery failure; production email delivery is not established by unit tests. |
| PR-06 | Implemented | Section 13C ZiG exchange-rate source validation exists in Python and TypeScript. |
| PR-07 | Implemented | Rolling-estimate non-finite/boolean validation is present. |
| PR-08 | Implemented / engine CI passed | Expanded cross-engine parity scenarios exist and current engine CI passed. |
| PR-09 | Partially verified / runtime configuration open | Phase 2 uses RATE_LIMIT_STORAGE_URL if configured, otherwise memory. Phase 3 standalone retains in-memory buckets. Verify actual production mode and backend store. |
| PR-10 | Implemented in source/tests; external scale check open | TinyFish persistent quota path, DNS/redirect guards and FX parser tests exist. |
| PR-11 | Implemented | Filtered/paginated history and registry-based tax-year defaults exist. |
| PR-12 | Implemented in code/tests; production file review open | Export injection tests and both routes exist. Inspect current generated PDF/XLSX before closing. |
| PR-13 | Partially complete | Payment presentation was clarified. Verify inferred-date and voided timestamp indicators across all history views. |
| PR-14 | Not assessed in this pass | Add only if diagnostic benefit justifies the scope. |
| PR-15 | Deliberately deferred | Float-to-NUMERIC migration needs full data inventory, pre/post reconciliation, compatibility and rollback. No production migration now. |

### New payment follow-up items

- **PAY-01 (High/P1):** Quick aggregate confirmation previously returned an outdated empty payments relationship although the database write had committed. Corrected in b156d27; Phase 2 backend CI passed after this fix.
- **PAY-02 (P1/UX):** Users could confuse total reconciliation with itemised payment entry. Clarified in 2813d27; synthetic adjustment labels updated in both execution modes.
- **PAY-03 (regression guard):** QPD3-to-QPD4 tests were added in 6a3343e and 653a0b3. This protects existing carry-forward logic; it was not a correction to the cumulative algorithm.


---

## Final release evidence — 21 December 2026

- **PAY-01:** Fixed in code and backend regression-tested. Immediate quick-total response now refreshes the payment relationship after commit.
- **PAY-02:** Payment total reconciliation and individual remittance forms have distinct labels and explicit anti-double-entry guidance.
- **PAY-03:** QPD3-to-QPD4 carry-forward covered in both Phase 2 and standalone test suites; earlier issue was a false positive, not a calculation bug.
- **EXP-01:** Quarter-summary PDF button provides an accessible status message after calling the existing jsPDF save helper and reports synchronous generation errors.
- **Production mode:** Confirmed Phase 2 Proxy Mode from the live health response. Shared rate-limit store remains an operational check for the separate backend.
- **Release:** 1b4539f169ba7f5b0688bafe111965211fe91cd2; GitHub workflow 50759304865 passed all four jobs; Vercel deployment dpl_6J7EnhaQDjaMCxmnU1FHsrf7jKvq READY.