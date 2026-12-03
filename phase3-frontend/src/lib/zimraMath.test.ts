import test from "node:test";
import assert from "node:assert/strict";
import {
  assessAccuracyDual,
  calculateQpd,
  computeCapitalAllowance,
  getTaxRules,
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
  assert.throws(() => calculateQpd({ ...baseInput(), tax_rate: 0.24 }), /controlled by the configured tax-year rules/i);
  assert.throws(() => calculateQpd({ ...baseInput(), aids_levy_rate: 0.04 }), /controlled by the configured tax-year rules/i);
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

test("section 13C sports credit reduces income tax before AIDS levy and exposes unused amount", () => {
  const result = calculateQpd({
    ...baseInput(),
    usd_sales: 100000,
    usd_expenses: emptyExpenses(),
    sports_expenditure_credit_usd: 1000,
  });
  assert.equal(result.sports_credit_applied_usd, 1000);
  assert.equal(result.sports_credit_carried_forward_usd, 0);
  assert.equal(result.tax_payable_usd, 11500);
  assert.equal(result.aids_levy_usd, 345);
  assert.equal(result.total_tax_usd, 11845);
});

test("Section 13C excess credit carries forward when tax is payable", () => {
  const result = calculateQpd({
    ...baseInput(),
    usd_sales: 1000,
    usd_expenses: emptyExpenses(),
    sports_expenditure_credit_usd: 100,
  });
  assert.equal(result.sports_credit_applied_usd, 100);
  assert.equal(result.sports_credit_carried_forward_usd, 25);
  assert.equal(result.sports_credit_added_to_assessed_loss_usd, 0);
  assert.equal(result.tax_payable_usd, 25);
});

test("section 13C credit is capped at USD 10,000 equivalent and is unavailable before 2026", () => {
  assert.throws(
    () => calculateQpd({ ...baseInput(), sports_expenditure_credit_usd: 10001 }),
    /USD 10,000/i
  );
  assert.throws(
    () => calculateQpd({ ...baseInput(), tax_year: 2025, sports_expenditure_credit_usd: 1 }),
    /available from the 2026/i
  );
});

test("section 13C credit cannot reduce income tax below zero", () => {
  const result = calculateQpd({
    ...baseInput(),
    usd_sales: 1000,
    usd_expenses: { ...emptyExpenses(), cost_of_sales: 1000 },
    sports_expenditure_credit_usd: 10000,
  });
  assert.equal(result.sports_credit_applied_usd, 0);
  assert.equal(result.sports_credit_carried_forward_usd, 0);
  assert.equal(result.sports_credit_added_to_assessed_loss_usd, 10000);
  assert.equal(result.tax_payable_usd, 0);
  assert.equal(result.aids_levy_usd, 0);
});

test("assessAccuracyDual and getTaxRules handle boundary inputs cleanly", () => {
  assert.throws(() => getTaxRules(1999), /tax year/i);
  assert.throws(() => getTaxRules(2027), /does not yet support tax year/i);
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
