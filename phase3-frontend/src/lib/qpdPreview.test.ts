import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRecalculationCreatePayload,
  buildRevisePrefill,
  computeEffectiveTaxRatePct,
  computeLiveQpdPreview,
  computePriorConfirmedPaid,
  extractRbzExchangeRate,
  findStaleCarryForwardQuarters,
  findStaleCarryForwardQuartersFromCalculations,
  parseMonthlySalesCsv,
  resolveBroughtForwardTaxYear,
  resolveDefaultExchangeRatePrefill,
  resolveEffectiveExchangeRate,
} from "./qpdPreview";
import { emptyAdjustments, emptyExpenses, QpdCalculationOut, QuarterBreakdown } from "./types";
import { calculateQpd } from "./zimraMath";

function makeCalc(overrides: Partial<QpdCalculationOut> = {}): QpdCalculationOut {
  const input_json = overrides.input_json ?? {
    usd_sales: 12000,
    zig_sales: 0,
    usd_expenses: { cost_of_sales: 0, salaries: 3000, other_expenses: 8900, capital_allowances: 0 },
    zig_expenses: emptyExpenses(),
    exchange_rate: 26.8,
    tax_rate: 0.25,
    aids_levy_rate: 0.03,
    quarter: overrides.quarter ?? 1,
    previous_qpds_paid_usd: 0,
    previous_qpds_paid_zig: 0,
    assessed_loss_usd: 0,
    assessed_loss_zig: 0,
    withholding_credits_usd: 0,
    withholding_credits_zig: 0,
  };
  return {
    id: overrides.id ?? "calc-1",
    business_id: "biz-1",
    tax_year: overrides.tax_year ?? 2026,
    quarter_label: overrides.quarter_label ?? "Q1",
    quarter: overrides.quarter ?? 1,
    input_json,
    result_json:
      overrides.result_json ??
      calculateQpd({
        ...input_json,
        tax_year: overrides.tax_year ?? 2026,
      }),
    actual_usd_paid: overrides.actual_usd_paid ?? null,
    actual_zig_paid: overrides.actual_zig_paid ?? null,
    payment_confirmed_at: overrides.payment_confirmed_at ?? null,
    status: overrides.status,
    superseded_by_id: overrides.superseded_by_id,
    payments: overrides.payments,
    created_at: overrides.created_at ?? "2026-03-20T10:00:00Z",
  };
}

test("computeLiveQpdPreview matches ZIMRA ITF12C Scenario A to the exact cent", () => {
  const preview = computeLiveQpdPreview({
    taxYear: 2026,
    quarter: 1,
    usdSales: 12000,
    zigSales: 0,
    usdExpenses: { cost_of_sales: 0, salaries: 3000, other_expenses: 8900, capital_allowances: 0 },
    zigExpenses: emptyExpenses(),
    exchangeRate: 26.8,
    taxRatePct: 25,
    aidsLevyPct: 3,
    assessedLossUsd: 0,
    assessedLossZig: 0,
    withholdingCreditsUsd: 0,
    withholdingCreditsZig: 0,
    calculations: [],
  });

  assert.equal(preview.ok, true);
  if (!preview.ok) return;

  assert.equal(preview.capApplied, true);
  assert.equal(preview.result.payment_ratio_usd, 0.5);
  assert.equal(preview.result.payment_ratio_zig, 0.5);
  assert.equal(preview.result.taxable_profit_usd, 50);
  assert.equal(preview.result.taxable_profit_zig, 1340);
  assert.equal(preview.result.net_payable_usd, 1.29);
  assert.equal(preview.result.net_payable_zig, 34.51);
  assert.equal(Number(preview.effectiveTaxRatePct.toFixed(2)), 25.75);
});

test("computeLiveQpdPreview uses actual trade ratio when ZiG sales exceed 50%", () => {
  const preview = computeLiveQpdPreview({
    taxYear: 2026,
    quarter: 1,
    usdSales: 2000,
    zigSales: 160800, // $6,000 equiv @ 26.8 => 25% USD / 75% ZiG
    usdExpenses: emptyExpenses(),
    zigExpenses: emptyExpenses(),
    exchangeRate: 26.8,
    taxRatePct: 25,
    aidsLevyPct: 3,
    assessedLossUsd: 0,
    assessedLossZig: 0,
    withholdingCreditsUsd: 0,
    withholdingCreditsZig: 0,
    calculations: [],
  });

  assert.equal(preview.ok, true);
  if (!preview.ok) return;
  assert.equal(preview.capApplied, false);
  assert.equal(Number(preview.result.payment_ratio_usd.toFixed(2)), 0.25);
  assert.equal(Number(preview.result.payment_ratio_zig.toFixed(2)), 0.75);
});

test("computePriorConfirmedPaid sums only confirmed prior quarters and flags unconfirmed ones", () => {
  const calcs = [
    makeCalc({
      id: "q1",
      quarter: 1,
      actual_usd_paid: 120,
      actual_zig_paid: 3200,
      payment_confirmed_at: "2026-03-24T12:00:00Z",
    }),
    makeCalc({
      id: "q2",
      quarter: 2,
      actual_usd_paid: null,
      actual_zig_paid: null,
      payment_confirmed_at: null,
    }),
    makeCalc({
      id: "q3-other-year",
      tax_year: 2025,
      quarter: 1,
      actual_usd_paid: 999,
      actual_zig_paid: 999,
      payment_confirmed_at: "2025-03-24T12:00:00Z",
    }),
  ];

  const summary = computePriorConfirmedPaid(calcs, 2026, 3);
  assert.equal(summary.previousPaidUsd, 120);
  assert.equal(summary.previousPaidZig, 3200);
  assert.deepEqual(summary.unconfirmedPriorQuarters, [2]);
});

test("computePriorConfirmedPaid uses only the latest revision of each prior quarter", () => {
  const old = makeCalc({
    id: "q1-old",
    quarter: 1,
    actual_usd_paid: 120,
    actual_zig_paid: 3200,
    payment_confirmed_at: "2026-03-24T12:00:00Z",
    created_at: "2026-03-20T10:00:00Z",
  });
  const revised = makeCalc({
    id: "q1-revised",
    quarter: 1,
    actual_usd_paid: 80,
    actual_zig_paid: 2100,
    payment_confirmed_at: "2026-03-25T12:00:00Z",
    created_at: "2026-04-02T10:00:00Z",
  });
  const summary = computePriorConfirmedPaid([old, revised], 2026, 2);
  assert.equal(summary.previousPaidUsd, 80);
  assert.equal(summary.previousPaidZig, 2100);
  assert.deepEqual(summary.unconfirmedPriorQuarters, []);
});

test("an unconfirmed latest revision supersedes an older confirmed payment", () => {
  const old = makeCalc({
    id: "q1-old",
    quarter: 1,
    actual_usd_paid: 120,
    actual_zig_paid: 3200,
    payment_confirmed_at: "2026-03-24T12:00:00Z",
    created_at: "2026-03-20T10:00:00Z",
  });
  const revised = makeCalc({
    id: "q1-revised",
    quarter: 1,
    actual_usd_paid: null,
    actual_zig_paid: null,
    payment_confirmed_at: null,
    created_at: "2026-04-02T10:00:00Z",
  });
  const summary = computePriorConfirmedPaid([old, revised], 2026, 2);
  assert.equal(summary.previousPaidUsd, 0);
  assert.equal(summary.previousPaidZig, 0);
  assert.deepEqual(summary.unconfirmedPriorQuarters, [1]);
});

test("preview refuses withholding credits without a certificate reference", () => {
  const preview = computeLiveQpdPreview({
    taxYear: 2026,
    quarter: 1,
    usdSales: 10000,
    zigSales: 0,
    usdExpenses: emptyExpenses(),
    zigExpenses: emptyExpenses(),
    exchangeRate: 26.8,
    taxRatePct: 25,
    aidsLevyPct: 3,
    assessedLossUsd: 0,
    assessedLossZig: 0,
    withholdingCreditsUsd: 100,
    withholdingCreditsZig: 0,
    calculations: [],
  });
  assert.equal(preview.ok, false);
  if (preview.ok) return;
  assert.match(preview.reason, /certificate or official statement reference/i);
});

test("revise prefill preserves the withholding certificate reference", () => {
  const calc = makeCalc();
  calc.input_json.withholding_credits_usd = 100;
  calc.input_json.withholding_credit_reference = "WHT-CERT-2026-001";
  const prefill = buildRevisePrefill(calc);
  assert.equal(prefill.withholdingCreditReference, "WHT-CERT-2026-001");
});

test("computeLiveQpdPreview rejects invalid exchange rate cleanly", () => {
  const preview = computeLiveQpdPreview({
    taxYear: 2026,
    quarter: 1,
    usdSales: 1000,
    zigSales: 0,
    usdExpenses: emptyExpenses(),
    zigExpenses: emptyExpenses(),
    exchangeRate: 0,
    taxRatePct: 25,
    aidsLevyPct: 3,
    assessedLossUsd: 0,
    assessedLossZig: 0,
    withholdingCreditsUsd: 0,
    withholdingCreditsZig: 0,
    calculations: [],
  });
  assert.equal(preview.ok, false);
});

test("parseMonthlySalesCsv handles headered CSV with currency formatting", () => {
  const csv = [
    "Month, USD, ZiG",
    'Jan, "$12,000.50", 0',
    "February, 8500, 25000",
    "3, 9000, ZWG 12000",
  ].join("\n");

  const res = parseMonthlySalesCsv(csv);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.rows.length, 3);
  assert.deepEqual(res.rows[0], { month: 1, usdAmount: 12000.5, zigAmount: 0 });
  assert.deepEqual(res.rows[1], { month: 2, usdAmount: 8500, zigAmount: 25000 });
  assert.deepEqual(res.rows[2], { month: 3, usdAmount: 9000, zigAmount: 12000 });
  assert.equal(res.totalUsd, 29500.5);
  assert.equal(res.totalZig, 37000);
});

test("parseMonthlySalesCsv handles headerless tab-separated spreadsheet paste", () => {
  const tsv = "4000\t12000\n4200\t15000\n4500\t18000";
  const res = parseMonthlySalesCsv(tsv);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.rows.length, 3);
  assert.equal(res.rows[0].month, 1);
  assert.equal(res.rows[2].month, 3);
  assert.equal(res.totalUsd, 12700);
  assert.equal(res.totalZig, 45000);
});

test("parseMonthlySalesCsv rejects negative values with row number", () => {
  const res = parseMonthlySalesCsv("Month, USD, ZiG\nJan, -100, 0");
  assert.equal(res.ok, false);
  if (res.ok) return;
  assert.match(res.error, /Row 2/);
});

test("buildRevisePrefill preserves all inputs and confirmed payment status", () => {
  const calc = makeCalc({
    quarter: 2,
    quarter_label: "Q2 - June update",
    actual_usd_paid: 450,
    actual_zig_paid: 12000,
    payment_confirmed_at: "2026-06-24T09:00:00Z",
  });
  const prefill = buildRevisePrefill(calc);
  assert.equal(prefill.quarter, 2);
  assert.equal(prefill.quarterLabel, "Q2 - June update");
  assert.equal(prefill.usdSales, 12000);
  assert.equal(prefill.exchangeRate, 26.8);
  assert.equal(prefill.taxRatePct, 25);
  assert.equal(prefill.aidsLevyPct, 3);
  assert.deepEqual(prefill.confirmedPayment, { actualUsdPaid: 450, actualZigPaid: 12000 });
});

test("computeEffectiveTaxRatePct computes corporate + AIDS levy correctly", () => {
  assert.equal(Number(computeEffectiveTaxRatePct(25, 3).toFixed(4)), 25.75);
});

test("assessed loss under 50:50 rule reduces taxable profit BEFORE the split", () => {
  const preview = computeLiveQpdPreview({
    taxYear: 2026,
    quarter: 1,
    usdSales: 500000,
    zigSales: 0,
    usdExpenses: { cost_of_sales: 400000, salaries: 0, other_expenses: 0, capital_allowances: 0 },
    zigExpenses: emptyExpenses(),
    exchangeRate: 26.8,
    taxRatePct: 25,
    aidsLevyPct: 3,
    assessedLossUsd: 80000,
    assessedLossZig: 0,
    withholdingCreditsUsd: 0,
    withholdingCreditsZig: 0,
    calculations: [],
  });
  assert.equal(preview.ok, true);
  if (!preview.ok) return;
  assert.equal(preview.ruleMode, "50_50_basis");
  assert.equal(preview.result.taxable_profit_usd, 10000);
  assert.equal(preview.result.taxable_profit_zig, 268000);
  assert.equal(preview.result.total_tax_usd, 2575);
  assert.equal(preview.result.total_tax_zig, 69010);
});

test("Paragraph 1B (USD <= 50%) isolates USD and ZiG revenues and expenses independently", () => {
  const preview = computeLiveQpdPreview({
    taxYear: 2026,
    quarter: 1,
    usdSales: 10000,
    zigSales: 804000, // 25% USD / 75% ZiG at 26.8
    usdExpenses: { cost_of_sales: 4000, salaries: 0, other_expenses: 0, capital_allowances: 0 },
    zigExpenses: { cost_of_sales: 200000, salaries: 0, other_expenses: 0, capital_allowances: 0 },
    exchangeRate: 26.8,
    taxRatePct: 25,
    aidsLevyPct: 3,
    assessedLossUsd: 0,
    assessedLossZig: 0,
    withholdingCreditsUsd: 0,
    withholdingCreditsZig: 0,
    calculations: [],
  });
  assert.equal(preview.ok, true);
  if (!preview.ok) return;
  assert.equal(preview.ruleMode, "currency_of_trade");
  assert.equal(preview.result.adjusted_income_usd, 10000);
  assert.equal(preview.result.adjusted_deductions_usd, 4000);
  assert.equal(preview.result.taxable_profit_usd, 6000);
  assert.equal(preview.result.adjusted_income_zig, 804000);
  assert.equal(preview.result.adjusted_deductions_zig, 200000);
  assert.equal(preview.result.taxable_profit_zig, 604000);
});

test("tax computation add-backs, recoupments, 2026 return dates, and IT/AL breakdown work accurately", () => {
  const preview = computeLiveQpdPreview({
    taxYear: 2026,
    quarter: 1,
    usdSales: 100000,
    zigSales: 0,
    usdExpenses: { cost_of_sales: 0, salaries: 0, other_expenses: 20000, capital_allowances: 0 },
    zigExpenses: emptyExpenses(),
    usdAdjustments: {
      ...emptyAdjustments(),
      depreciation: 2000,
      fines_penalties: 1000,
      recoupments: 5000,
      exempt_income: 3000,
      finance_costs: 1000,
      scrapping_allowance: 500,
    },
    exchangeRate: 26.8,
    taxRatePct: 25,
    aidsLevyPct: 3,
    assessedLossUsd: 0,
    assessedLossZig: 0,
    withholdingCreditsUsd: 0,
    withholdingCreditsZig: 0,
    calculations: [],
  });
  assert.equal(preview.ok, true);
  if (!preview.ok) return;
  assert.equal(preview.result.adjusted_income_usd, 51000);
  assert.equal(preview.result.adjusted_deductions_usd, 9250);
  assert.deepEqual(
    preview.result.schedule.map((s) => s.return_date),
    ["20 March", "20 June", "20 September", "15 December"]
  );
  assert.ok((preview.result.schedule[0].income_tax_usd ?? 0) > 0);
  assert.ok((preview.result.schedule[0].aids_levy_usd ?? 0) > 0);
});

test("preview rejects add-backs exceeding other expenses entered", () => {
  const preview = computeLiveQpdPreview({
    taxYear: 2026,
    quarter: 1,
    usdSales: 10000,
    zigSales: 0,
    usdExpenses: { cost_of_sales: 0, salaries: 0, other_expenses: 500, capital_allowances: 0 },
    zigExpenses: emptyExpenses(),
    usdAdjustments: { ...emptyAdjustments(), depreciation: 600 },
    exchangeRate: 26.8,
    taxRatePct: 25,
    aidsLevyPct: 3,
    assessedLossUsd: 0,
    assessedLossZig: 0,
    withholdingCreditsUsd: 0,
    withholdingCreditsZig: 0,
    calculations: [],
  });
  assert.equal(preview.ok, false);
  if (preview.ok) return;
  assert.match(preview.reason, /exceed other expenses/i);
});

test("computeLiveQpdPreview rejects invalid tax years, quarters, and out-of-range tax rates", () => {
  const base = {
    taxYear: 2026,
    quarter: 1,
    usdSales: 10000,
    zigSales: 0,
    usdExpenses: emptyExpenses(),
    zigExpenses: emptyExpenses(),
    exchangeRate: 26.8,
    taxRatePct: 25,
    aidsLevyPct: 3,
    assessedLossUsd: 0,
    assessedLossZig: 0,
    withholdingCreditsUsd: 0,
    withholdingCreditsZig: 0,
    calculations: [],
  };
  assert.equal(computeLiveQpdPreview({ ...base, taxYear: 1999 }).ok, false);
  assert.equal(computeLiveQpdPreview({ ...base, quarter: 5 }).ok, false);
  assert.equal(computeLiveQpdPreview({ ...base, taxRatePct: 120 }).ok, false);
  assert.equal(computeLiveQpdPreview({ ...base, aidsLevyPct: -1 }).ok, false);
  assert.equal(computeLiveQpdPreview({ ...base, usdSales: NaN }).ok, false);
});

test("buildRevisePrefill defaults missing nested expense keys safely", () => {
  const partialCalc = makeCalc();
  partialCalc.input_json = {
    ...partialCalc.input_json,
    usd_expenses: { cost_of_sales: 500 } as typeof partialCalc.input_json.usd_expenses,
  };
  const prefill = buildRevisePrefill(partialCalc);
  assert.equal(prefill.usdExpenses.cost_of_sales, 500);
  assert.equal(prefill.usdExpenses.salaries, 0);
  assert.equal(prefill.usdExpenses.other_expenses, 0);
  assert.equal(prefill.usdExpenses.capital_allowances, 0);
});

test("buildRevisePrefill defaults missing adjustment keys safely", () => {
  const partialCalc = makeCalc();
  partialCalc.input_json = {
    ...partialCalc.input_json,
    usd_adjustments: { depreciation: 750 } as typeof partialCalc.input_json.usd_adjustments,
  };
  const prefill = buildRevisePrefill(partialCalc);
  assert.equal(prefill.usdAdjustments.depreciation, 750);
  assert.equal(prefill.usdAdjustments.fines_penalties, 0);
  assert.equal(prefill.zigAdjustments.recoupments, 0);
});

test("resolveDefaultExchangeRatePrefill returns valid business default rate or null", () => {
  assert.equal(resolveDefaultExchangeRatePrefill({ default_exchange_rate: 30.5 }), 30.5);
  assert.equal(resolveDefaultExchangeRatePrefill({ default_exchange_rate: 0 }), null);
  assert.equal(resolveDefaultExchangeRatePrefill(null), null);
});

test("resolveEffectiveExchangeRate falls back for Notice 58 only and preserves explicit rates", () => {
  assert.equal(
    resolveEffectiveExchangeRate(31.2, { default_exchange_rate: 28, special_qpd_case: "notice58_unregistered_trade" }, true),
    31.2
  );
  assert.equal(
    resolveEffectiveExchangeRate(null, { default_exchange_rate: 28, special_qpd_case: "notice58_unregistered_trade" }, true),
    28
  );
  assert.equal(
    resolveEffectiveExchangeRate(null, { default_exchange_rate: 0, special_qpd_case: "notice58_unregistered_trade" }, true),
    26.8
  );
  assert.equal(
    resolveEffectiveExchangeRate(null, { default_exchange_rate: 28, special_qpd_case: "standard" }, false),
    null
  );
});

test("resolveBroughtForwardTaxYear sets taxYear - 1 once brought-forward credit > 0 for taxYear > 2026", () => {
  assert.equal(resolveBroughtForwardTaxYear(2026, 500, 0, null), null);
  assert.equal(resolveBroughtForwardTaxYear(2027, 500, 0, null), 2026);
  assert.equal(resolveBroughtForwardTaxYear(2027, 0, 12000, null), 2026);
  assert.equal(resolveBroughtForwardTaxYear(2028, 500, 0, 2026), 2026);
  assert.equal(resolveBroughtForwardTaxYear(2027, 0, 0, null), null);
});

test("computeLiveQpdPreview computes Notice 58 fixed quarterly USD even when exchange rate is blank", () => {
  const preview = computeLiveQpdPreview({
    taxYear: 2026,
    quarter: 2,
    usdSales: 0,
    zigSales: 0,
    usdExpenses: emptyExpenses(),
    zigExpenses: emptyExpenses(),
    exchangeRate: null,
    taxRatePct: 25,
    aidsLevyPct: 3,
    assessedLossUsd: 0,
    assessedLossZig: 0,
    withholdingCreditsUsd: 0,
    withholdingCreditsZig: 0,
    specialQpdCase: "notice58_unregistered_trade",
    registeredWithZimra: false,
    notice58TradeType: "car_dealer",
    calculations: [
      makeCalc({
        id: "q1-n58",
        quarter: 1,
        actual_usd_paid: 15000,
        actual_zig_paid: 0,
        payment_confirmed_at: "2026-03-25T10:00:00Z",
      }),
    ],
  });

  assert.equal(preview.ok, true);
  if (!preview.ok) return;
  assert.equal(preview.ruleMode, "notice58_fixed_quarterly");
  assert.equal(preview.result.total_tax_usd, 60000);
  assert.equal(preview.result.cumulative_due_usd, 30000);
  assert.equal(preview.result.net_payable_usd, 15000);
  assert.equal(preview.result.schedule[0].usd, 15000);
});

test("computeLiveQpdPreview still rejects explicit zero or negative exchange rate on Notice 58", () => {
  const preview = computeLiveQpdPreview({
    taxYear: 2026,
    quarter: 1,
    usdSales: 0,
    zigSales: 0,
    usdExpenses: emptyExpenses(),
    zigExpenses: emptyExpenses(),
    exchangeRate: 0,
    taxRatePct: 25,
    aidsLevyPct: 3,
    assessedLossUsd: 0,
    assessedLossZig: 0,
    withholdingCreditsUsd: 0,
    withholdingCreditsZig: 0,
    specialQpdCase: "notice58_unregistered_trade",
    registeredWithZimra: false,
    notice58TradeType: "car_dealer",
    calculations: [],
  });
  assert.equal(preview.ok, false);
  if (preview.ok) return;
  assert.match(preview.reason, /exchange rate/i);
});

test("findStaleCarryForwardQuarters detects quarters whose carried previous_paid differs from confirmed priors", () => {
  const baseRow = (quarter: number): QuarterBreakdown => ({
    quarter,
    quarter_label: `QPD${quarter}`,
    due_date: "25 June",
    has_calculation: true,
    calculation_id: `calc-${quarter}`,
    calculated_at: "2026-06-01T10:00:00Z",
    projected_annual_profit_usd: 10000,
    projected_annual_profit_zig: 268000,
    total_projected_tax_usd: 2575,
    total_projected_tax_zig: 69010,
    cumulative_percentage: 0.35,
    required_cumulative_tax_usd: 901.25,
    required_cumulative_tax_zig: 24153.5,
    previous_paid_usd: 0,
    previous_paid_zig: 0,
    net_due_usd: 901.25,
    net_due_zig: 24153.5,
    actual_usd_paid: null,
    actual_zig_paid: null,
    payment_confirmed_at: null,
    rule_mode: "50_50_basis",
  });

  const q1 = {
    ...baseRow(1),
    cumulative_percentage: 0.1,
    actual_usd_paid: 257.5,
    actual_zig_paid: 6901,
    payment_confirmed_at: "2026-03-25T10:00:00Z",
  };
  const q2Stale = { ...baseRow(2), previous_paid_usd: 0, previous_paid_zig: 0 };
  const q3Synced = { ...baseRow(3), cumulative_percentage: 0.65, previous_paid_usd: 257.5, previous_paid_zig: 6901 };

  assert.deepEqual(findStaleCarryForwardQuarters([q1, q2Stale, q3Synced]), [2]);
});

test("buildRecalculationCreatePayload preserves inputs and omits previous_qpds_paid_* for backend auto-sum", () => {
  const calc = makeCalc({ quarter: 2, quarter_label: "QPD2" });
  calc.input_json.previous_qpds_paid_usd = 500;
  calc.input_json.previous_qpds_paid_zig = 13400;
  calc.input_json.withholding_credits_usd = 120;
  calc.input_json.withholding_credit_reference = "WHT-09";

  const payload = buildRecalculationCreatePayload(calc);
  assert.equal(payload.quarter, 2);
  assert.equal(payload.tax_year, 2026);
  assert.equal(payload.usd_sales, 12000);
  assert.equal(payload.withholding_credits_usd, 120);
  assert.equal(payload.withholding_credit_reference, "WHT-09");
  assert.equal("previous_qpds_paid_usd" in payload, false);
  assert.equal("previous_qpds_paid_zig" in payload, false);
});

test("findStaleCarryForwardQuartersFromCalculations detects Q2 needing sync after Q1 payment confirmation", () => {
  const q1Confirmed = makeCalc({
    id: "q1-c",
    quarter: 1,
    quarter_label: "QPD1",
    actual_usd_paid: 1.29,
    actual_zig_paid: 34.51,
    payment_confirmed_at: "2026-03-25T10:00:00Z",
    created_at: "2026-03-20T10:00:00Z",
  });
  const q2BeforeConfirm = makeCalc({
    id: "q2-c",
    quarter: 2,
    quarter_label: "QPD2",
    created_at: "2026-06-01T10:00:00Z",
  });
  assert.deepEqual(
    findStaleCarryForwardQuartersFromCalculations([q1Confirmed, q2BeforeConfirm], 2026),
    [2]
  );

  const q2AfterSync = makeCalc({
    id: "q2-synced",
    quarter: 2,
    quarter_label: "QPD2",
    input_json: {
      ...q2BeforeConfirm.input_json,
      quarter: 2,
      previous_qpds_paid_usd: 1.29,
      previous_qpds_paid_zig: 34.51,
    },
    created_at: "2026-06-02T10:00:00Z",
  });
  assert.deepEqual(
    findStaleCarryForwardQuartersFromCalculations([q1Confirmed, q2BeforeConfirm, q2AfterSync], 2026),
    []
  );
});

test("computePriorConfirmedPaid and stale carry-forward ignore voided and superseded calculations", () => {
  const voidedQ1 = makeCalc({
    id: "q1-void",
    quarter: 1,
    status: "voided",
    actual_usd_paid: 500,
    actual_zig_paid: 12000,
    payment_confirmed_at: "2026-03-25T10:00:00Z",
    created_at: "2026-03-26T10:00:00Z",
  });
  const supersededQ1 = makeCalc({
    id: "q1-sup",
    quarter: 1,
    status: "superseded",
    superseded_by_id: "q1-act",
    actual_usd_paid: 900,
    actual_zig_paid: 20000,
    payment_confirmed_at: "2026-03-24T10:00:00Z",
    created_at: "2026-03-21T10:00:00Z",
  });
  const activeQ1 = makeCalc({
    id: "q1-act",
    quarter: 1,
    status: "active",
    actual_usd_paid: 100,
    actual_zig_paid: 2680,
    payment_confirmed_at: "2026-03-25T10:00:00Z",
    created_at: "2026-03-25T10:00:00Z",
  });

  const paid = computePriorConfirmedPaid([voidedQ1, supersededQ1, activeQ1], 2026, 2);
  assert.equal(paid.previousPaidUsd, 100);
  assert.equal(paid.previousPaidZig, 2680);

  const voidedOnly = computePriorConfirmedPaid([voidedQ1], 2026, 2);
  assert.equal(voidedOnly.previousPaidUsd, 0);
  assert.equal(voidedOnly.previousPaidZig, 0);
  assert.deepEqual(voidedOnly.unconfirmedPriorQuarters, []);

  assert.deepEqual(
    findStaleCarryForwardQuartersFromCalculations([voidedQ1, activeQ1], 2026),
    []
  );
});

test("extractRbzExchangeRate ignores dates, Run IDs, and URLs while extracting official rates", () => {
  assert.equal(
    extractRbzExchangeRate(
      "RBZ Interbank Rate published 10 Dec 2026 · Run ID: 12 · https://www.rbz.co.zw/2026/12 · 26.8542 ZiG/USD"
    ),
    26.8542
  );
  assert.equal(
    extractRbzExchangeRate('Date: 2026-12-10 | {"interbank_rate": 27.15} | USD=27.15'),
    27.15
  );
  assert.equal(
    extractRbzExchangeRate("10/12/2026 · 1 USD = 28.45 ZWG · published Dec 10, 2026"),
    28.45
  );
  assert.equal(
    extractRbzExchangeRate("Published 10 Dec 2026 with Run ID: 99 and no rate available"),
    null
  );
});



