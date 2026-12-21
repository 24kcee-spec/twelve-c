# TWELVE C — TEST PLAN & VERIFICATION MATRIX

> **Honesty Rule:** This document strictly separates checks **actually executed and passed in the container environment** from checks requiring external CI runners (`pytest`, PostgreSQL `postgres:16`, Python wheels `openpyxl`/`reportlab`/`fastapi`/`alembic`) or live cloud credentials (Neon, Render, Vercel).

## 1. Local Environment Execution Summary (Verified)

| Suite | Command | Environment Capability | Verified Result |
|---|---|---|---|
| Python bytecode compilation | `python3 -m compileall -q phase1-engine phase2-backend` | Local Python 3 stdlib | **Passed** (exit 0 across all source & test files) |
| Python engine directory parity | `diff -ru -x "__pycache__" -x "*.pyc" phase1-engine/src/zimra_qpd phase2-backend/engine/zimra_qpd` | Local `diff` | **Passed** (byte-for-byte identical) |
| Phase 1 core pure-Python engine smoke assertions | Ephemeral `python3` runner exercising `calculator.py`, `section13c.py`, `rolling_estimate.py`, `tax_rules.py` (including ZiG `exchange_rate_source` rejection on `None`/`""` and `bool`/`NaN`/`Inf` rejection) | Local Python 3 stdlib (`pytest` not installed in container) | **Passed** (`PYTHON_SMOKE_OK`; temp script deleted) |
| Phase 3 TypeScript unit, parity, export & security tests | `npx --yes tsx --tsconfig phase3-frontend/tsconfig.json --test phase3-frontend/src/lib/*.test.ts phase3-frontend/src/lib/server/*.test.ts` | Local Node + `tsx` + `python3` cross-check | **Passed: 142 / 142 tests, 0 failures** (includes 20 Python↔TS full schedule parity scenarios, TinyFish RBZ parser tests, OOXML formula-injection & PDF ledger tests, SSRF/redirect/rate-limit/rollback tests, and idempotency/lineage/filter route tests) |
| Phase 3 TypeScript typecheck | `./phase3-frontend/node_modules/typescript/bin/tsc -p phase3-frontend/tsconfig.json --noEmit` | Local `tsc` 5.5.4 | **Passed** (0 errors) |
| Phase 3 production build & ESLint | `compile_applet` & `lint_applet` | Local Next.js 14 build + ESLint | **Passed** (build succeeded, lint exit 0) |
| Browser E2E visual & functional check | `playwright-cli` against `http://localhost:3000` (desktop `1440x900` & mobile `390x844`) | Local headless Chromium | **Passed** (Landing, Study onboarding, Business creation, QPD3 calculation, Payment recording + reversal + ledger, `/integrations`, mobile `390x844` `overflow: false`, 0 console errors/warnings) |

## 2. CI / External Suites Requiring GitHub Actions or Cloud Targets

| Suite | Workflow / Target | Reason Not Run Locally in Container | Expected Verification |
|---|---|---|---|
| Phase 1 full pytest (`test_xlsx_export.py`, `test_pdf_export.py`, parametrized suites) | `.github/workflows/test.yml` (`phase1-engine`) | `pytest`, `openpyxl`, `reportlab` wheels not installed in Node container | Runs automatically on PR/push (`python -m pytest -q phase1-engine/tests`) |
| Phase 2 FastAPI + SQLite async test suite (`test_auth.py`, `test_businesses_and_qpd.py`, `test_payments_and_revisions.py`, `test_qpd_reconciliation.py`, etc.) | `.github/workflows/test.yml` (`phase2-backend`) | `fastapi`, `sqlalchemy`, `aiosqlite`, `alembic` not installed in Node container | Runs automatically on PR/push (`python -m pytest -q phase2-backend/tests`) |
| Real PostgreSQL Alembic migration (`f1a2b3c4d5e6`) & partial-unique constraint test | `.github/workflows/test.yml` (`postgres-migrations` job, `postgres:16`) | No running Postgres server in Node container | Runs `alembic upgrade head` against `postgres:16` service in CI |
| Live Neon / Render / Vercel production deploy & smoke test | Neon DB, Render Web Service, Vercel `prj_d7G34kSS7dINeo6WEIVtVm4diREX` | No Git push credentials or Neon/Render/Vercel tokens in container | Operator pushes commit, runs `alembic upgrade head` against Neon, confirms Render deploy, and verifies Vercel production build |


---

## 3. Actual remote CI evidence — 21 December 2026

A result applies to its exact commit SHA. A successful run on an earlier commit does not prove a later commit passes.

| Workflow run | Commit | Phase 1 engine/parity | Phase 2 API tests | PostgreSQL 16 migrations | Phase 3 typecheck/tests/lint/build | Overall |
|---|---|---|---|---|---|---|
| 50757551296 | 2813d27 | Passed | Passed | Passed | Passed | Passed |
| 50757629984 | 6a3343e | Passed | Passed | Passed | Passed | Passed |
| 50757657172 | 653a0b3 | Passed | Failed: one new assertion | Passed | Passed | Failed |
| 50758112963 | b156d27 | Passed | Passed after response refresh fix | Passed | Passed at last observed job poll | Passed at last observed job poll |
| 50758181571 | 0182b68 | Passed | Passed | Passed | Passed | **Passed** |

The failing test on 653a0b3 was useful: it showed that the quick-confirm API response contained an empty payments list after the write. This exposed PAY-01, the stale ORM relationship described in the current-state addendum. The code now explicitly refreshes that relationship after commit. The Phase 2 backend job subsequently passed on b156d27.

The privacy-policy wording correction was committed at 0182b68. Its exact workflow run (50758181571) subsequently completed successfully across all four jobs. The documentation-only commit created after that run has its own workflow and must be checked separately.

## 4. What these CI runs prove — and what they do not

**Proved by the listed runs:** Phase 1 engine/parity, Phase 2 backend tests on the CI fixture, Phase 3 typecheck/unit tests/lint/build, and PostgreSQL 16 migration/constraint checks on runs marked passed.

**Not proved:** full QPD/payment business workflows under real PostgreSQL concurrency; Neon production-data integrity; live provider email delivery; shared production rate-limit storage; cross-account penetration testing; a fresh authenticated browser workflow after the latest commit; or PDF/XLSX outputs from a current production calculation.

The earlier local browser E2E test-matrix entries are historical and do not substitute for a new browser run against the latest production deployment.


---

## 5. Final release — 21 December 2026

| Workflow run | Commit | Phase 1 engine/parity | Phase 2 API | PostgreSQL 16 migrations/constraints | Phase 3 typecheck/tests/lint/build | Overall |
|---|---|---|---|---|---|---|
| 50759304865 | 1b4539f | Passed | Passed | Passed | Passed | **Passed** |

The Phase 3 run includes the quarter-summary PDF feedback handler. The code invokes the existing synchronous jsPDF save helper, displays a status message when the browser download request is issued, and sends synchronous generation errors to the dashboard error display.

Vercel deployment dpl_6J7EnhaQDjaMCxmnU1FHsrf7jKvq is READY for the same commit and includes the twelve-c.vercel.app production alias.

Read-only production HTTP checks after this deployment: / 200; /study 200; /learn 200; /tutorial 200; /legal/privacy-policy 200; /api/health 200 with rule version 2026.2 and supported years [2025, 2026].

The PDF button itself was not clicked in an authenticated production session. Its code path passed the frontend TypeScript/unit/lint/build job; actual browser download behaviour should still be checked in the next authenticated product acceptance test.