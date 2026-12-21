# TWELVE C — CURRENT STATE & EXECUTION REPORT

**Assessment date:** 21 December 2026  
**Repository:** 24kcee-spec/twelve-c  
**Branch:** main  
**Scope:** Current source inspection, targeted tax-law verification, GitHub Actions, Vercel metadata and read-only public-route smoke testing.

## 1. Executive assessment

Twelve C is a substantial accounting information system prototype with a multi-phase architecture, Zimbabwe-specific QPD rules, dual-currency calculation, revision lifecycle, payment ledger, tax adjustments, Section 13C, exports, authentication, Study Mode and educational material.

It is beyond a basic tax calculator. Its strongest contribution is the combination of a QPD calculation engine with an accounting working-paper trail: quarter history, payments, currency treatment, calculation explanation and export preparation. That is technically ambitious for a BCom Honours Accounting project.

It is **not yet defensible as an independently verified tax-compliance product**. The remaining gap is primarily proof: complete statutory coverage, real persistence behaviour, current exports and repeatable end-to-end testing. Describe it as a QPD calculation and accounting-support prototype, not a ZIMRA-certified system or filing integration.

## 2. Repository and deployment baseline

The supplied baseline was 7865e34dc08823590a9ad96eb728c084ff932f7e, which had a READY Vercel deployment. Work on 21 December was committed directly to main.

| Commit | Change |
|---|---|
| 2813d27 | Clarified total remittance reconciliation versus itemised payment entry in PaymentTracker.tsx. |
| 0d72d4f | Renamed the Phase 2 synthetic aggregate adjustment reference. |
| 5f79f26 | Renamed the proxy route's synthetic aggregate adjustment reference. |
| dd346c3 | Renamed the standalone PostgreSQL adapter's synthetic aggregate adjustment reference. |
| 6a3343e | Added standalone payment-confirmation retry and QPD3-to-QPD4 regression coverage. |
| 653a0b3 | Added Phase 2 QPD3-to-QPD4 regression coverage; this test exposed the stale response defect. |
| b156d27 | Fixed the stale Phase 2 payment relationship returned after aggregate confirmation. |
| 0182b68 | Corrected privacy-policy wording to describe one-way password hashing, not encrypted passwords. |

Vercel deployment dpl_2kEdmXSJ4Mff3SMw5cGvjWMDByvP for commit 0182b68 was subsequently reported READY. The documentation-only commit c3dc5a4 was still building when checked. Confirm the latest deployment and public alias before claiming every documentation change is live.

## 3. Architecture

The repository contains:
- Phase 1: Python QPD calculation engine, tax-rule registry, Section 13C, rolling estimate, capital allowances and exports.
- Phase 2: FastAPI, SQLAlchemy, Alembic, authentication, payments, persistence and server exports.
- Phase 3: Next.js UI, preview mirror, API route handler, optional standalone PostgreSQL adapter, dashboard, payment ledger, Study Mode, Learn and Tutorial.
- Phase 4: separate future fiscalisation workstream; left untouched.

The route handler supports a proxy to Phase 2 or standalone mode through its own PostgreSQL adapter and TypeScript mirror. Browser calculations are previews; saved calculations are recomputed server-side.

Vercel metadata showed a configured NEXT_PUBLIC_API_URL entry, but its value was not retrieved. Production likely uses Proxy Mode; the destination was not independently confirmed. Vercel metadata did not return DATABASE_URL, BACKEND_URL or API_INTERNAL_URL. Actual mode and backend rate-limit storage need confirmation.

## 4. Financial-integrity findings and changes

### 4.1 Payment ledger response — a genuine defect found and fixed in code

The backend aggregate-confirmation path committed adjustment rows and updated the paid totals. However, the route had loaded the calculation and its payments relationship before the write. The ORM identity map could return that previously loaded empty collection after commit. The immediate API response could show a paid total but an empty ledger; a later request could show the committed row.

Fixed in phase2-backend/app/crud/qpd_calculation.py by refreshing the payments relationship after commit. The new backend regression test checks that the immediate response contains the adjustment row, repeated saving of the same total does not add another row, and a QPD3 payment carries into QPD4. Phase 2 CI on b156d27 subsequently passed.

### 4.2 Total remittance reconciliation versus individual payments — UX ambiguity fixed in code

The app supports two operations:
- Reconcile a quarter's **total** already remitted. The API writes only the difference between that total and the ledger net.
- Add a distinct **individual remittance** with date, currency, amount and PRN/evidence reference.

The earlier live test entered USD 10 through both forms. This produced USD 20 because they were two separate user commands; that is not a backend retry duplicating one transaction. The actual defect was unclear labels that could lead users to enter the same real remittance twice.

The PaymentTracker labels now describe the total reconciliation operation and warn not to record the same remittance in both routes. Synthetic adjustment rows are labelled “Quick total reconciliation adjustment”.

### 4.3 QPD3-to-QPD4 carry-forward — original suspicion disproved

The earlier live example had annual USD tax of $12,231.25 and QPD4 due of $12,211.25 after USD 20 was recorded via two distinct entries. This equals the cumulative annual target less USD 20. It was not a fresh Q4 instalment and did not ignore QPD3 payments.

New tests now cover the QPD3-to-QPD4 path in Phase 2 and standalone mode. No calculation logic was changed for the false-positive observation.

### 4.4 Other safeguards present in current code

Current source includes one active calculation per business/year/quarter constraints, transactional supersession paths, idempotency keys, row locking for payment/reversal operations, payment lineage, void-state controls and timestamps, and persistent TinyFish quotas. CI verifies relevant code/migration tests; this is not a production-scale concurrency audit.

## 5. Statutory verification — first pass

The detailed traceability document is TWELVE_C_STATUTORY_REGISTER_2026.md.

Confirmed in this pass:
- Section 72(7): QPD instalments of 10%, 25%, 30% and 35%, paid by 25 March, 25 June, 25 September and 20 December.
- Return dates: SI 81 of 2025 separated return submission from payment. ZIMRA Notice 53 lists 20 March, 20 June, 20 September and 15 December as QPD return dates.
- Section 72(10)/(11): subsection 10 concerns a short-paid QPD instalment being deemed unpaid after its due date; subsection 11 gives the Commissioner-General discretion to waive all/part of section 71(2) interest in specified circumstances, including underestimation by not more than 10% or another sufficient cause. Not a blanket 90%/95% threshold or fixed 100% shortfall penalty.
- Rates: ZIMRA's online rates page lists 25% for individual trade/investment and 25% for company/trust; AIDS levy is 3% of tax chargeable. The 25% individual_trade entry is therefore not the same as applying progressive PAYE bands to trade income.
- 2026 currency rule: more than 50% estimated total income in foreign currency triggers the 50:50 basis; otherwise currency of trade. Exactly 50% is not more than 50%.
- Section 13C: Finance Act No. 7 of 2025 inserted the sports expenditure credit from 1 January 2026; the engine captures the main eligibility, evidence, cap and carry-forward conditions.
- 2027: Finance Bill H.B. 14 of 2026 had passed both Houses but awaited presidential signature/gazetting according to Veritas Bill Watch 50/2026 dated 14 December. The registry appropriately has no 2027 rule set.

This is a targeted first pass, not full legal certification of every taxpayer classification, allowance, WHT credit, capital allowance and special case.

## 6. Security and privacy

Phase 2 passwords use Argon2; Phase 3 standalone uses scrypt. The privacy-policy phrase “password (stored encrypted)” conflicted with the actual implementation and the policy's later hashing statement. It now says that password is stored as a one-way hash. No plain-text password is stored.

Phase 2 SlowAPI uses RATE_LIMIT_STORAGE_URL if configured, otherwise it falls back to memory. Phase 3 standalone limiter uses a process-local Map, which is not a shared serverless limiter. Actual production mode and separate backend rate-limit configuration are not confirmed. Treat this as an operational verification item, not a proven production vulnerability.

No credentials, environment values or real production user records were retrieved. No real account was used. No Study Mode session or payment was created during this execution. Existing fictional QA test records from the earlier 18 December test were not deleted because their cleanup boundary was not independently verified.

## 7. Public application smoke check

A read-only browser smoke check before the latest code commits found:
- / loaded the public homepage.
- /study loaded the study entry screen and showed the backend connection/wake-up message.
- /learn loaded the learning centre.
- /tutorial loaded the tutorial page.

No browser-visible page error was observed. This did not test an authenticated workflow after the December 21 changes, nor inspect current production PDF/XLSX files.

## 8. CI evidence

- Run 50757629984 on 6a3343e: all four jobs passed.
- Run 50757657172 on 653a0b3: Phase 2 failed one new assertion exposing the stale response relationship; other jobs passed.
- Run 50758112963 on b156d27: Phase 1, Phase 2 backend and PostgreSQL jobs passed; frontend/build passed at last observed job poll.
- Run 50758181571 on 0182b68: **all four jobs passed** — Phase 1 engine/parity, Phase 2 API, PostgreSQL migrations/constraints, and Phase 3 typecheck/tests/lint/build.

See TWELVE_C_TEST_MATRIX.md. Do not label current main head fully CI-green until its exact SHA workflow has completed successfully.

## 9. Remaining work

### P0 — must be confirmed before real-client reliance
1. Complete final CI for current main head.
2. Confirm Vercel production deployment for the latest commit.
3. Run an isolated authenticated QPD1–QPD4 workflow after deployment with real ledger entry, total reconciliation, repeated save, reversal and revision.
4. Complete statutory matrix covering every enabled taxpayer category, Notice 58 case, rate, credit and capital allowance.
5. Verify production API mode and shared rate-limit storage without disclosing secrets.
6. Reconcile current saved calculation results against generated Excel/PDF files.

### P1 — important
1. Verify payment adjustments/reversals across dashboard, history, working papers and exports.
2. Test proxy and standalone execution modes independently.
3. Inspect monetary column types and plan a migration/reconciliation; do not convert Float/DOUBLE columns blindly.
4. Inspect actual export downloads using Excel-compatible tooling and PDF rendering.
5. Test authentication, ownership scoping and deletion/retention.

### P2 — product and academic
1. Conduct task-based usability tests with accounting students and business recordkeepers using fictional data.
2. Collect SUS and selected DeLone–McLean information-quality/system-quality feedback.
3. Improve statutory explanations and disclose that user-entered payments are not independently acknowledged by ZIMRA.
4. Improve study-task instrumentation without collecting unnecessary personal or financial data.

### Deliberately not undertaken
- No speculative 2027 rules.
- No fiscalisation integration.
- No rewrite or framework/package replacement.
- No destructive Study Mode cleanup.
- No Float-to-NUMERIC production migration without reconciliation/rollback evidence.
- No claims of ZIMRA or third-party security certification.

## 10. Academic judgement

For a NUST BCom Honours Accounting project, Twelve C addresses a genuine practical problem, has a Zimbabwe-specific contribution and contains meaningful accounting-system functionality. The strongest framing is the design and evaluation of a digital QPD accounting support system that improves calculation traceability, payment reconciliation and working-paper preparation in a multicurrency setting.

Its case will be strengthened by measurable evidence rather than feature count: statutory traceability, reference calculations, QPD reconciliation, usable exports, task completion, error rates, usability scores and candid limitations. It is above an ordinary calculator prototype, but its legal coverage and production-grade verification remain incomplete.


---

## 11. Final release verification — 21 December 2026

**Verified application-code SHA:** 1b4539f169ba7f5b0688bafe111965211fe91cd2.

- GitHub Actions run 50759304865 completed successfully: Phase 1 engine/parity, Phase 2 API, PostgreSQL 16 migration/constraints and Phase 3 typecheck/unit tests/lint/production build all passed.
- Vercel deployment dpl_6J7EnhaQDjaMCxmnU1FHsrf7jKvq is READY, aliases include twelve-c.vercel.app.
- Public read-only production checks returned HTTP 200 for /, /study, /learn, /tutorial, /legal/privacy-policy and /api/health.
- The PDF summary dashboard action now reports that a download request was issued and catches synchronous generation errors. The authenticated production click/download itself has not yet been tested.

The live health payload confirms Phase 2 Proxy Mode; the Phase 2 external/shared rate-limit store remains unverified. No user account or production financial data was modified in the final production smoke check.