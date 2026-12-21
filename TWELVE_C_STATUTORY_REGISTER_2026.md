# TWELVE C — STATUTORY SOURCE REGISTER AND RULE-TO-CODE REVIEW (2026)

**Reviewed:** 21 December 2026  
**Purpose:** Record primary sources used for the current first-pass review. This is an engineering traceability register, not legal advice or tax-practitioner certification.

## 1. Source register

| Source | Publication / effective date | Relevant subject | Use in Twelve C | Status / limitation |
|---|---|---|---|---|
| ZIMRA, Income Tax Act [Chapter 23:06], consolidated text updated to 1 December 2024 | Consolidation cutoff: 1 Dec 2024 | s71 interest; s72 QPD provisional tax | compliance.py, tax_rules.py, calculation schedule | Official primary text, but must be read with later Acts, SIs and notices. |
| Income Tax Act s72(7) | Current text in ZIMRA consolidation | 10/25/30/35 instalments and payment dates | 2025/2026 QPD registry | Keep payment dates distinct from return submission dates. |
| ZIMRA Public Notice 53 — Due Dates for Submission of Returns | SI 81 of 2025; effective from 28 Aug 2025 | Return due dates: 20 Mar, 20 Jun, 20 Sep, 15 Dec | 2026 return-date registry | Official notice expressly separates return from payment dates. |
| ZIMRA Public Notice 17 of 2026 | Issued 6 Mar 2026 as identified in ZIMRA publication | 2026 QPD schedule | 2026 QPD registry | Preserve source copy and compare quarter-specific notice. |
| ZIMRA Public Notice 36 of 2026 | 2026 | QPD/quarter-specific administration | 2026 QPD source basis | Archive full official copy and effective wording in evidence set. |
| ZIMRA Public Notice 58 of 2026 — Fourth QPD 2026 | Oct 2026 | Q4 return date, foreign-currency basis, Notice 58 unregistered-trader fixed amounts | tax_rules.py and Notice 58 special regime | Applies to 2026; never automatically extend to 2027. |
| ZIMRA Tax Rates page | Viewed 21 Dec 2026 | 25% individual trade/investment; 25% companies/trusts; special taxpayer rates; 3% AIDS levy | taxpayer-rate resolver / rate explanations | Online guidance can change; keep dated snapshots. Full special-category eligibility review remains open. |
| Finance Act No. 7 of 2025 | s13C effective 1 Jan 2026 | Sports expenditure credit | section13c.py, calculation fields and tests | Finance Act reproduced by Veritas; retain an official Gazette copy where obtainable. |
| Finance Bill H.B. 14 of 2026 | Gazetted 4 Dec 2026, later passed both Houses | Proposed 2027 changes | No 2027 rules enabled | As at 21 Dec 2026, latest located Bill Watch says awaiting Presidential signature and gazetting. A Bill is not an enacted Act. |

## 2. QPD rule mapping

| Rule | Source | Code location | Review |
|---|---|---|---|
| QPD1 10%; payment by 25 March | Income Tax Act s72(7)(a); ZIMRA payment calendar | TAX_RULES_2026.qpd_rules[1] | Matches. |
| QPD2 25%; payment by 25 June | Income Tax Act s72(7)(b); ZIMRA payment calendar | TAX_RULES_2026.qpd_rules[2] | Matches. |
| QPD3 30%; payment by 25 September | Income Tax Act s72(7)(c); ZIMRA payment calendar | TAX_RULES_2026.qpd_rules[3] | Matches. |
| QPD4 35%; payment by 20 December | Income Tax Act s72(7)(d); ZIMRA payment calendar | TAX_RULES_2026.qpd_rules[4] | Matches. |
| QPD return dates 20 Mar / 20 Jun / 20 Sep / 15 Dec | SI 81 of 2025; ZIMRA Notice 53; Notice 58 for 2026 Q4 | TAX_RULES_2026 return_date fields | Matches; distinct from payment due dates. |
| More than 50% foreign-currency estimated income -> 50:50 basis | 2026 ZIMRA QPD notices including Notice 58 | Currency-basis calculation | 2026 rule matches. Exactly 50% does not exceed threshold. |
| 50% or less foreign-currency income -> currency of trade | 2026 QPD notices | Currency-basis calculation | Matches. |
| Notice 58 fixed amounts for specified unregistered operators | ZIMRA Notice 58 of 2026 | NOTICE58_UNREGISTERED_TRADE_TYPES | Configured categories/amounts match reviewed notice; limited to 2026. |
| s72(10) short-payment treatment | Income Tax Act s72(10) | compliance.py explanatory text; no penalty engine | Correctly described as unpaid provisional tax after due date. |
| s72(11) interest-waiver discretion | Income Tax Act s72(11) | compliance.py explanatory text; no automatic waiver score | Describes discretion to waive section 71(2) interest in specified cases. No universal 90/95% rule. |

## 3. Section 72 interpretation checkpoint

The ZIMRA consolidated Income Tax Act text states:
- Section 72(10) deems the relevant QPD deficit (payment below the prescribed percentage of tax actually due) unpaid provisional tax after the payment date.
- Section 72(11) permits the Commissioner-General to waive all or part of section 71(2) interest where specified special circumstances prevented payment, the instalment estimate was underestimated by not more than 10%, tax rates increased, or there was another sufficient cause.

Twelve C must continue to distinguish:
1. Estimated annual liability and cumulative instalment target.
2. Amount actually paid and evidenced by the taxpayer.
3. Deficit against the prescribed instalment percentage.
4. Interest under section 71(2).
5. The Commissioner's statutory discretion to waive interest.

Twelve C does not decide legal compliance, grant an interest waiver or calculate a universal fixed shortfall penalty. A recorded payment is user-entered and is not independently verified against a bank, TaRMS or ZIMRA.

## 4. Tax rates and taxpayer classification notes

ZIMRA's online Tax Rates page distinguishes trade/investment income from employment remuneration:
- Individual income from trade and investments: 25%.
- Company/trust: 25%.
- Pension fund trade/investment: 15%.
- Special mining lease: 15%.
- Licensed investor: 0% for first five years, then 25%.
- Approved BOOT/BOT: 0% for first five years, 15% for second five years.
- Industrial-park developer and approved tourist-development-zone operator: concessionary zero-rate period followed by 25%, subject to statutory eligibility.
- Manufacturing-exporter tiers: 20%, 17.5%, 15%, depending on export percentage category.
- AIDS levy: 3% based on tax chargeable.

**Important distinction:** The progressive PAYE tax table applies to remuneration. It must not be used to challenge the 25% tax rate for an individual's trade/investment income. Conversely, the trade rate must not be applied to employment income as a PAYE calculation.

The headline rate does not prove concession eligibility. The application needs to preserve supporting approvals/licences, years-in-operation, export percentage and effective dates. This first pass has not completed full eligibility verification for every special category.

## 5. Section 13C mapping

Finance Act No. 7 of 2025 inserted section 13C with effect from 1 January 2026. Main statutory elements represented by the current engine:
- Corporate taxpayer deriving trade/investment income.
- ZIMRA-registered taxpayer and preceding-year tax compliance.
- Compliance with applicable NSSA requirements.
- Qualifying rural sports academy or registered youth development programme.
- Expenditure incurred in the assessment year claimed.
- Proof of qualifying expenditure and purpose.
- US$10,000 or local-currency equivalent cap.
- Excess credit is not refunded, but may carry into the next year; assessed-loss treatment is handled separately.

The engine validates supporting references and claimant confirmations. It does not connect to SRC, NSSA or ZIMRA to independently verify programme registration, tax clearance, NSSA compliance or evidence authenticity. UI language must not imply independent verification.

## 6. Exchange-rate governance

26.80 ZiG/USD in a demo is an illustrative/user-entered value, not proof of an official rate for a period. Preserve:
- Currency pair and rate.
- Applicable date/period.
- Source/reference.
- Retrieval/entry date.
- Whether user-entered or retrieved.
- Override history.
- Calculation/rule version used.

Do not enable retrieved exchange rates without a reproducible dated source. If unavailable, require manual entry/review and label it user-supplied.

## 7. 2027 activation gate

As at 21 December 2026, the Finance Bill H.B. 14 of 2026 had passed through Parliament, but the latest located Veritas notice dated 14 December says the Bill was being prepared for Presidential signature and gazetting.

A Finance Bill is not an enacted Act. The registry correctly includes 2025 and 2026 only. Add 2027 after the enacted Finance Act, applicable statutory instruments and ZIMRA notices are available and reviewed. Each material rule must have effective dates, source mapping and engine test vectors. Until then, 2027 must remain unsupported.

## 8. Primary source links

1. [ZIMRA Income Tax Act, Chapter 23:06 — consolidated to 1 December 2024](https://www.zimra.co.zw/legislation/category/17-acts?download=4233%3Aincome-tax-act-updated-to-1st-dec-2024)
2. [ZIMRA legislation and Acts directory](https://www.zimra.co.zw/legislation/17-acts)
3. [ZIMRA Public Notice 53 — Due Dates for Submission of Returns](https://www.zimra.co.zw/public-notices?download=4391%3Apublic-notice-53-of-due-dates-for-submission-of-returns)
4. [ZIMRA Public Notice 58 of 2026 — Fourth QPD 2026](https://www.zimra.co.zw/public-notices?download=4553%3Apublic-notice-58-of-2026-forth-qpd-2026)
5. [ZIMRA Tax Payment Dates](https://www.zimra.co.zw/domestic-taxes/tax-payment-dates)
6. [ZIMRA Tax Rates](https://www.zimra.co.zw/domestic-taxes/corporate/tax-rates)
7. [Finance Act No. 7 of 2025 — published copy](https://www.zimbabwesituation.com/news/bill-watch-50-2026/Finance%20Act%2C%20Act%20No.%207%20of%202025.pdf)
8. [Finance Bill H.B. 14 of 2026](https://www.veritaszim.net/sites/veritas_d/files/Finance%20Bill%202026%20%28HB%2014%2C%202026%29.pdf)
9. [Veritas Bill Watch 50/2026 — pending assent/gazetting status, 14 December 2026](https://www.veritaszim.net/sites/veritas_d/files/)

## 9. Open legal verification register

| ID | Open question | Why open | Required evidence |
|---|---|---|---|
| TAX-01 | Every special taxpayer rate/concession | This pass checked headline rates, not all eligibility clauses and interactions. | Statutory provision, approval conditions, dates and tests per category. |
| TAX-02 | Complete 2026 Notice 17/36 quarter-specific pack | Not all notices were archived and compared clause-by-clause here. | Official notice copies, extracted rule specification and test vectors. |
| TAX-03 | Withholding tax credits | Not every Section 80 certificate, cap, type and currency rule was checked. | Relevant Act sections, current guidance and separate tests. |
| TAX-04 | Capital allowances, SIA, wear-and-tear and disposals | Full rates and elections need their own mapping. | Fourth Schedule and amendments linked to fields/tests. |
| TAX-05 | Period-specific FX source | A user-entered demo value does not establish the official rate. | Dated ZIMRA/RBZ snapshot and provenance history. |
| TAX-06 | Section 13C external evidence authenticity | The app validates fields/references but does not query the registries. | Accurate UI disclosure and source records. |
| TAX-07 | 2027 rules | Bill not proven enacted as at review date; no 2027 QPD notice registered. | Signed/gazetted Act, SIs and ZIMRA notices. |

