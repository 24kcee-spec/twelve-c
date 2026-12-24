import test from "node:test";
import assert from "node:assert/strict";
import {
  assessAccuracyDual,
  calculateQpd,
  computeCapitalAllowance,
  getTaxRules,
  resolveTaxpayerTaxRate,
  resolveWithholdingBreakdown,
  roundHalfUpCents,
} from "./zimraMath";
import { computeAnnual, roundToCents } from "./rollingEstimate";
import { emptyAdjustments, emptyExpenses } from "./types";

function baseInput() {
  return {
    usd_sales: 12000,
    zig_sales: 0,
    tax_year: 2026,
    usd_expenses: { cost_of_sales: 0, salaries: 3000, other_expenses: 8900, capital_allowances: 0 },
    zig_expenses: emptyExpenses(),
    exchange_rate: 26.8,
    tax_rate: 0.25,
    aids_levy_rate: 0.03,
    quarter: 1,
    previous_qpds_paid_usd: 0,
    previous_qpds_paid_zig: 0,
    assessed_loss_usd: 0,
    assessed_loss_zig: 0,
    withholding_credits_usd: 0,
    withholding_credits_zig: 0,
  };
}

test("roundHalfUpCents and roundToCents round positive and negative half-cents symmetrically away from zero", () => {
  assert.equal(roundHalfUpCents(100.005), 100.01);
  assert.equal(roundHalfUpCents(-100.005), -100.01);
  assert.equal(roundHalfUpCents(NaN), 0);
  assert.equal(roundToCents(100.005), 100.01);
  assert.equal(roundToCents(-100.005), -100.01);
  assert.equal(roundToCents(Infinity), 0);
});

test("calculateQpd rejects non-finite, out-of-range rates, negative fields, and invalid quarters", () => {
  assert.throws(() => calculateQpd({ ...baseInput(), exchange_rate: NaN }), /exchange_rate/i);
  assert.throws(() => calculateQpd({ ...baseInput(), exchange_rate: 0 }), /exchange_rate/i);
  assert.throws(() => calculateQpd({ ...baseInput(), tax_rate: -0.01 }), /tax_rate/i);
  assert.throws(() => calculateQpd({ ...baseInput(), tax_rate: 1.05 }), /tax_rate/i);
  assert.throws(() => calculateQpd({ ...baseInput(), aids_levy_rate: NaN }), /aids_levy_rate/i);
  assert.throws(() => calculateQpd({ ...baseInput(), aids_levy_rate: 1.2 }), /aids_levy_rate/i);
  assert.throws(() => calculateQpd({ ...baseInput(), usd_sales: Infinity }), /sales/i);
  assert.throws(() => calculateQpd({ ...baseInput(), zig_sales: -1 }), /sales/i);
  assert.throws(() => calculateQpd({ ...baseInput(), quarter: 1.5 }), /quarter/i);
  assert.throws(() => calculateQpd({ ...baseInput(), quarter: 0 }), /quarter/i);
  assert.throws(() => calculateQpd({ ...baseInput(), quarter: 5 }), /quarter/i);
  assert.throws(() => calculateQpd({ ...baseInput(), assessed_loss_usd: NaN }), /finite/i);
  assert.throws(() => calculateQpd({ ...baseInput(), withholding_credits_zig: -5 }), /negative/i);
  assert.throws(
    () =>
      calculateQpd({
        ...baseInput(),
        usd_adjustments: { ...emptyAdjustments(), exempt_income: 20000 },
      }),
    /exempt income/i
  );
});

test("calculateQpd always takes tax_rate and aids_levy_rate from the tax-year registry", () => {
  const res = calculateQpd({
    ...baseInput(),
    usd_sales: 100_000,
    zig_sales: 0,
    usd_expenses: emptyExpenses(),
    tax_rate: 0.2,
    aids_levy_rate: 0.01,
    tax_year: 2026,
  });
  const rules = getTaxRules(2026);
  assert.equal(res.tax_payable_usd, 12_500);
  assert.equal(res.aids_levy_usd, rules.aidsLevyRate * res.tax_payable_usd);
});

test("calculateQpd supports zero income cleanly without division by zero", () => {
  const res = calculateQpd({
    ...baseInput(),
    usd_sales: 0,
    zig_sales: 0,
    usd_expenses: emptyExpenses(),
  });
  assert.equal(res.rule_mode, "zero_income");
  assert.equal(res.net_payable_usd, 0);
  assert.equal(res.net_payable_zig, 0);
});

test("computeAnnual annualises entered months and applies only the one-off adjustment", () => {
  const res = computeAnnual({ months: [1000, NaN, 2000], oneOff: 500 }, 3);
  assert.equal(res.sum, 3000);
  assert.equal(res.base, 12000);
  assert.equal(res.adjusted, 12500);
  assert.equal(res.buffered, 12500);
});

test("computeCapitalAllowance calculates SIA only; non-SIA W&T is not guessed", () => {
  assert.equal(
    computeCapitalAllowance({ category: "motor_vehicle", cost: NaN, year_acquired: 2024, elect_sia: false }, 2026),
    0
  );
  assert.equal(
    computeCapitalAllowance({ category: "motor_vehicle", cost: 10000, year_acquired: 2024, elect_sia: true }, 2026),
    2500
  );
  assert.equal(
    computeCapitalAllowance({ category: "motor_vehicle", cost: 10000, year_acquired: 2020, elect_sia: true }, 2026),
    0
  );
  assert.equal(
    computeCapitalAllowance({ category: "motor_vehicle", cost: 10000, year_acquired: 2025, elect_sia: false }, 2026),
    0
  );
});

const validSection13C = {
  taxpayer_category: "company_or_trust" as const,
  sports_corporate_taxpayer_confirmed: true,
  sports_activity_type: "registered_youth_development_programme" as const,
  sports_programme_name: "Community Youth Sports Programme",
  sports_programme_registration_reference: "SRC-REG-2026-001",
  sports_expenditure_date: "2026-07-15",
  sports_prior_year_tax_compliant: true,
  sports_nssa_compliant: true,
  sports_evidence_reference: "INV-SPORT-001",
};

test("Section 13C qualifying expenditure reduces income tax before AIDS levy", () => {
  const result = calculateQpd({ ...baseInput(), ...validSection13C, usd_sales: 100000, usd_expenses: emptyExpenses(), sports_expenditure_credit_usd: 1000 });
  assert.equal(result.sports_credit_eligible_usd, 1000);
  assert.equal(result.sports_credit_applied_usd, 1000);
  assert.equal(result.sports_credit_carried_forward_usd, 0);
  assert.equal(result.tax_payable_usd, 11500);
  assert.equal(result.aids_levy_usd, 345);
  assert.equal(result.total_tax_usd, 11845);
});

test("Section 13C excess credit is carried forward when tax is payable", () => {
  const result = calculateQpd({ ...baseInput(), ...validSection13C, usd_sales: 1000, usd_expenses: emptyExpenses(), sports_expenditure_credit_usd: 275 });
  assert.equal(result.sports_credit_applied_usd, 125);
  assert.equal(result.sports_credit_carried_forward_usd, 150);
  assert.equal(result.sports_credit_added_to_assessed_loss_usd, 0);
  assert.equal(result.tax_payable_usd, 0);
});

test("Section 13C caps qualifying expenditure at USD 10,000 equivalent and rejects unsupported year", () => {
  const capped = calculateQpd({ ...baseInput(), ...validSection13C, usd_sales: 100000, usd_expenses: emptyExpenses(), sports_expenditure_credit_usd: 15000 });
  assert.equal(capped.sports_credit_eligible_usd, 10000);
  assert.equal(capped.sports_credit_applied_usd, 10000);
  assert.throws(() => calculateQpd({ ...baseInput(), ...validSection13C, tax_year: 2025, sports_expenditure_credit_usd: 1 }), /available from the 2026/i);
});

test("Section 13C adds current-year entitlement to a genuine assessed loss", () => {
  const result = calculateQpd({ ...baseInput(), ...validSection13C, usd_sales: 1000, usd_expenses: { ...emptyExpenses(), cost_of_sales: 2000 }, sports_expenditure_credit_usd: 10000 });
  assert.equal(result.sports_credit_applied_usd, 0);
  assert.equal(result.sports_credit_carried_forward_usd, 0);
  assert.equal(result.sports_credit_added_to_assessed_loss_usd, 10000);
  assert.equal(result.tax_payable_usd, 0);
});

test("Section 13C requires the statutory claimant and expenditure evidence", () => {
  assert.throws(() => calculateQpd({ ...baseInput(), sports_expenditure_credit_usd: 1 }), /corporate entity/i);
  assert.throws(() => calculateQpd({ ...baseInput(), ...validSection13C, sports_prior_year_tax_compliant: false, sports_expenditure_credit_usd: 1 }), /preceding year/i);
  assert.throws(() => calculateQpd({ ...baseInput(), ...validSection13C, sports_nssa_compliant: false, sports_expenditure_credit_usd: 1 }), /NSSA/i);
  assert.throws(() => calculateQpd({ ...baseInput(), ...validSection13C, sports_evidence_reference: "", sports_expenditure_credit_usd: 1 }), /evidence/i);
  assert.throws(() => calculateQpd({ ...baseInput(), ...validSection13C, sports_expenditure_date: "2025-12-31", sports_expenditure_credit_usd: 1 }), /tax year/i);
});

test("Section 13C applies the USD equivalent cap across USD and ZiG expenditure", () => {
  const result = calculateQpd({
    ...baseInput(),
    ...validSection13C,
    usd_sales: 100000,
    usd_expenses: emptyExpenses(),
    sports_expenditure_credit_usd: 6000,
    sports_expenditure_credit_zig: 107200,
    sports_exchange_rate_source: "RBZ Interbank Rate",
  });
  assert.equal(result.sports_credit_eligible_usd, 6000);
  assert.equal(result.sports_credit_eligible_zig, 107200);
});

test("assessAccuracyDual and getTaxRules handle boundary inputs cleanly", () => {
  assert.throws(() => getTaxRules(1999), /tax year/i);
  assert.throws(() => getTaxRules(2101), /tax year/i);
  const rules2027 = getTaxRules(2027);
  assert.equal(rules2027.taxYear, 2027);
  assert.equal(rules2027.ruleVersion, "2026.2-cf");
  assert.equal(rules2027.corporateTaxRate, 0.25);
  assert.equal(rules2027.aidsLevyRate, 0.03);
  const rules2024 = getTaxRules(2024);
  assert.equal(rules2024.taxYear, 2024);
  assert.equal(rules2024.ruleVersion, "2025.1-cf");
  const calc2027 = calculateQpd({ ...baseInput(), tax_year: 2027, usd_sales: 40000, zig_sales: 0 });
  assert.equal(calc2027.rule_version, "2026.2-cf");
  const fixed2027 = calculateQpd({
    ...baseInput(),
    tax_year: 2027,
    quarter: 1,
    special_qpd_case: "notice58_unregistered_trade",
    registered_with_zimra: false,
    notice58_trade_type: "spare_parts_dealer",
  });
  assert.equal(fixed2027.rule_mode, "notice58_fixed_quarterly");
  assert.equal(fixed2027.net_payable_usd, 9000);
  const comp = assessAccuracyDual(1000, 26800, 850, 26800, true);
  assert.equal(comp.overall_status, "review_required");
  assert.equal(comp.usd.status, "review_required");
  assert.equal(comp.usd.accuracy_ratio, null);
  assert.equal(comp.usd.shortfall_to_90pct, null);
  assert.equal(comp.usd.shortfall_to_95pct, null);
  assert.equal(comp.usd.max_penalty_exposure, null);
  assert.match(comp.usd.message, /not a statutory compliance or penalty assessment/i);
  assert.equal(comp.zig.status, "review_required");
});


test("taxpayer classification rates and special QPD cases are explicit and fail closed", () => {
  assert.equal(resolveTaxpayerTaxRate(2026, "pension_fund"), 0.15);
  assert.equal(resolveTaxpayerTaxRate(2026, "manufacturing_exporter", undefined, 51), 0.15);
  assert.throws(() => resolveTaxpayerTaxRate(2026, "boot_bot_operator", 11), /beyond the second five-year period/i);
  const fixed = calculateQpd({ ...baseInput(), quarter: 2, special_qpd_case: "notice58_unregistered_trade", registered_with_zimra: false, notice58_trade_type: "spare_parts_dealer" });
  assert.equal(fixed.rule_mode, "notice58_fixed_quarterly");
  assert.equal(fixed.net_payable_usd, 18000);
  const migrated = calculateQpd({ ...baseInput(), special_qpd_case: "migrated_professional", taxpayer_category: "individual_trade", registered_with_zimra: false });
  assert.equal(migrated.rule_mode, "50_50_basis");
  assert.ok(migrated.total_tax_usd > 0);
});

test("Section 13C supports rural sports academies, rejects individuals, and enforces compliance on brought-forward balances", () => {
  const academy = calculateQpd({
    ...baseInput(),
    usd_sales: 100000,
    usd_expenses: emptyExpenses(),
    taxpayer_category: "company_or_trust",
    sports_corporate_taxpayer_confirmed: true,
    sports_activity_type: "rural_sports_academy",
    sports_programme_name: "Matobo Rural Academy",
    sports_rural_location: "Matobo Rural District Council",
    sports_rural_academy_qualification_confirmed: true,
    sports_expenditure_date: "2026-08-01",
    sports_prior_year_tax_compliant: true,
    sports_nssa_compliant: true,
    sports_evidence_reference: "INV-RDC-01",
    sports_expenditure_credit_usd: 2500,
  });
  assert.equal(academy.sports_credit_applied_usd, 2500);

  assert.throws(
    () =>
      calculateQpd({
        ...baseInput(),
        ...validSection13C,
        taxpayer_category: "individual_trade",
        sports_expenditure_credit_usd: 500,
      }),
    /corporate entity/i
  );

  assert.throws(
    () =>
      calculateQpd({
        ...baseInput(),
        tax_year: 2026,
        sports_corporate_taxpayer_confirmed: true,
        sports_prior_year_tax_compliant: true,
        sports_nssa_compliant: true,
        sports_credit_brought_forward_usd: 500,
        sports_credit_brought_forward_tax_year: 2025,
        sports_credit_brought_forward_reference: "WP-2025",
      }),
    /first eligible year, 2026/i
  );

  assert.throws(
    () =>
      calculateQpd({
        ...baseInput(),
        sports_corporate_taxpayer_confirmed: true,
        sports_prior_year_tax_compliant: false,
        sports_nssa_compliant: true,
        sports_credit_brought_forward_usd: 500,
      }),
    /preceding year/i
  );
});

test("ITF 12C sequence applies pre-levy other_tax_credits before Section 13C and AIDS levy, and post-levy split WHT", () => {
  const res = calculateQpd({
    ...baseInput(),
    ...validSection13C,
    quarter: 3,
    usd_sales: 100000,
    zig_sales: 0,
    usd_expenses: emptyExpenses(),
    other_tax_credits_usd: 1500,
    other_tax_credits_zig: 40200,
    other_tax_credit_reference: "DTR-2026-04",
    sports_expenditure_credit_usd: 2000,
    withholding_section80_usd: 400,
    withholding_directors_fees_usd: 100,
    withholding_other_usd: 50,
    withholding_credit_reference: "WHT-2026-MULTI",
  });

  // 100,000 USD -> 50:50 split => adjusted_income_usd 50,000; excess transferred 50,000
  assert.equal(res.original_income_usd, 100000);
  assert.equal(res.adjusted_income_usd, 50000);
  assert.equal(res.fifty_fifty_excess_usd_transferred, 50000);
  assert.equal(res.quarter_percentage, 0.3);
  assert.equal(res.cumulative_percentage, 0.65);

  // Gross IT USD = 50,000 * 25% = 12,500
  assert.equal(res.income_tax_before_credits_usd, 12500);
  // Pre-levy credits: 1,500 other + 2,000 Sec 13C => Net IT = 9,000
  assert.equal(res.other_credits_applied_usd, 1500);
  assert.equal(res.sports_credit_applied_usd, 2000);
  assert.equal(res.tax_payable_usd, 9000);
  // 3% AIDS levy on 9,000 = 270 -> Total tax = 9,270
  assert.equal(res.aids_levy_usd, 270);
  assert.equal(res.total_tax_usd, 9270);
  // 65% cumulative = 6,025.50; less 550 total WHT = 5,475.50
  assert.equal(res.withholding_total_usd, 550);
  assert.equal(res.net_payable_usd, 5475.5);
});

test("resolveWithholdingBreakdown sums separated WHT channels and falls back cleanly to legacy field", () => {
  const split = resolveWithholdingBreakdown({
    withholding_section80_usd: 300.125,
    withholding_directors_fees_usd: 150,
    withholding_other_usd: 49.875,
    withholding_credits_usd: 999,
  });
  assert.equal(split.section80Usd, 300.13);
  assert.equal(split.directorsUsd, 150);
  assert.equal(split.otherUsd, 49.88);
  assert.equal(split.totalUsd, 500);

  const legacy = resolveWithholdingBreakdown({ withholding_credits_usd: 250, withholding_credits_zig: 1000 });
  assert.equal(legacy.otherUsd, 250);
  assert.equal(legacy.totalUsd, 250);
  assert.equal(legacy.totalZig, 1000);

  assert.throws(() => resolveWithholdingBreakdown({ withholding_section80_usd: -1 }), /negative/i);
});

test("Section 13C enforces exchange-rate source whenever ZiG spend > 0", () => {
  assert.throws(
    () =>
      calculateQpd({
        ...baseInput(),
        ...validSection13C,
        usd_sales: 100000,
        usd_expenses: emptyExpenses(),
        sports_expenditure_credit_zig: 26800,
        sports_exchange_rate_source: "",
      }),
    /exchange-rate source/i
  );
  assert.throws(
    () =>
      calculateQpd({
        ...baseInput(),
        ...validSection13C,
        usd_sales: 100000,
        usd_expenses: emptyExpenses(),
        sports_expenditure_credit_zig: 26800,
        sports_exchange_rate_source: undefined,
      }),
    /exchange-rate source/i
  );
});

