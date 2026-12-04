import test from "node:test";
import assert from "node:assert/strict";
import { buildTarmsFilingSheet, formatTarmsClipboardSummary } from "./tarmsExport";
import { emptyAdjustments, emptyExpenses, QpdStoredInput } from "./types";
import { calculateQpd } from "./zimraMath";

test("buildTarmsFilingSheet maps Par 1A 50:50 result into copy-ready TaRMS portal boxes", () => {
  const input: QpdStoredInput = {
    usd_sales: 100000,
    zig_sales: 0,
    usd_expenses: { cost_of_sales: 40000, salaries: 10000, other_expenses: 5000, capital_allowances: 0 },
    zig_expenses: emptyExpenses(),
    usd_adjustments: emptyAdjustments(),
    zig_adjustments: emptyAdjustments(),
    exchange_rate: 26.8,
    tax_rate: 0.25,
    aids_levy_rate: 0.03,
    quarter: 2,
    previous_qpds_paid_usd: 579.38,
    previous_qpds_paid_zig: 15527.25,
    assessed_loss_usd: 0,
    assessed_loss_zig: 0,
    withholding_credits_usd: 250,
    withholding_credits_zig: 0,
    withholding_credit_reference: "WHT-2026-88",
  };
  const result = calculateQpd({ ...input, tax_year: 2026 });
  const sheet = buildTarmsFilingSheet(result, input, 2026);

  assert.equal(sheet.isNotice58, false);
  assert.equal(sheet.ruleMode, "50_50_basis");
  assert.equal(sheet.returnDueDate, "20 June 2026");
  assert.equal(sheet.paymentDueDate, "25 June 2026");

  const byId = new Map(sheet.rows.map((r) => [r.id, r]));
  assert.equal(byId.get("gross-sales")?.usdCopyValue, "100000.00");
  assert.equal(byId.get("adj-income")?.usdCopyValue, "50000.00");
  assert.equal(byId.get("adj-income")?.zigCopyValue, "1340000.00");
  assert.equal(byId.get("wht")?.hint, "Cert ref: WHT-2026-88");
  assert.equal(byId.get("net-payable")?.usdCopyValue, result.net_payable_usd.toFixed(2));
  assert.equal(byId.get("net-payable")?.zigCopyValue, result.net_payable_zig.toFixed(2));

  const summary = formatTarmsClipboardSummary(sheet);
  assert.match(summary, /ITF12C|TaRMS QPD2 \(2026\)/);
  assert.match(summary, /Return Due: 20 June 2026 \| Payment Due: 25 June 2026/);
  assert.match(summary, /\[WHT\] Less creditable withholding tax/);
});

test("buildTarmsFilingSheet builds USD-only fixed boxes for Public Notice 58", () => {
  const input: QpdStoredInput = {
    usd_sales: 0,
    zig_sales: 0,
    usd_expenses: emptyExpenses(),
    zig_expenses: emptyExpenses(),
    exchange_rate: 26.8,
    tax_rate: 0.25,
    aids_levy_rate: 0.03,
    quarter: 2,
    previous_qpds_paid_usd: 9000,
    previous_qpds_paid_zig: 0,
    assessed_loss_usd: 0,
    assessed_loss_zig: 0,
    withholding_credits_usd: 0,
    withholding_credits_zig: 0,
  };
  const result = calculateQpd({
    ...input,
    tax_year: 2026,
    special_qpd_case: "notice58_unregistered_trade",
    registered_with_zimra: false,
    notice58_trade_type: "spare_parts_dealer",
  });

  const sheet = buildTarmsFilingSheet(result, input, 2026);
  assert.equal(sheet.isNotice58, true);
  assert.equal(sheet.rows.length, 5);
  assert.equal(sheet.rows[0].usdCopyValue, "9000.00");
  assert.equal(sheet.rows[4].usdCopyValue, "9000.00");
  assert.ok(sheet.rows.every((r) => r.usdOnly === true));

  const summary = formatTarmsClipboardSummary(sheet);
  assert.match(summary, /Public Notice 58/);
  assert.doesNotMatch(summary, /ZiG/);
});
