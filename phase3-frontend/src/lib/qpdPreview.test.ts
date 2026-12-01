import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRevisePrefill,
  computeEffectiveTaxRatePct,
  computeLiveQpdPreview,
  computePriorConfirmedPaid,
  parseMonthlySalesCsv,
} from "./qpdPreview";
import { emptyExpenses, QpdCalculationOut } from "./types";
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
