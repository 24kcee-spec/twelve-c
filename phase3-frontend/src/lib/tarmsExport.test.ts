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

  assert.equal(sheet.ruleVersion, "2026.2");
  assert.match(sheet.statutoryRef ?? "", /PN 17\/36\/58 of 2026/);

  const summary = formatTarmsClipboardSummary(sheet);
  assert.match(summary, /ZIMRA TaRMS QPD2 \(2026\) · W4 TaRMS preparation/);
  assert.match(summary, /Rule Version: v2026\.2/);
  assert.match(summary, /Return Due: 20 June 2026 \| Payment Due: 25 June 2026/);
  assert.match(summary, /\[WHT\] Less creditable withholding tax/);
  assert.match(summary, /self-reported/i);
  assert.match(summary, /SRC, NSSA, or ZIMRA/);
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

test("buildTarmsFilingSheet orders IT_GROSS before 13C before Net IT and preserves 25% statutory rate", () => {
  const input: QpdStoredInput = {
    usd_sales: 100000,
    zig_sales: 0,
    usd_expenses: { cost_of_sales: 40000, salaries: 0, other_expenses: 0, capital_allowances: 0 },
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
    sports_expenditure_credit_usd: 4000,
    sports_expenditure_credit_zig: 0,
    sports_activity_type: "rural_sports_academy",
    sports_programme_name: "Chivi Rural Sports Academy",
    sports_rural_location: "Chivi RDC",
    sports_rural_academy_qualification_confirmed: true,
    sports_expenditure_date: "2026-02-10",
    sports_prior_year_tax_compliant: true,
    sports_nssa_compliant: true,
    sports_evidence_reference: "INV-S13C-2026-09",
    sports_corporate_taxpayer_confirmed: true,
  };
  const result = calculateQpd({ ...input, tax_year: 2026 });
  const sheet = buildTarmsFilingSheet(result, input, 2026);

  assert.equal(Number((sheet.taxRatePct ?? 0).toFixed(2)), 25);
  assert.equal(Number((sheet.aidsLevyPct ?? 0).toFixed(2)), 3);

  const ids = sheet.rows.map((r) => r.id);
  const idxGross = ids.indexOf("gross-income-tax");
  const idx13c = ids.indexOf("sec-13c");
  const idxNetIt = ids.indexOf("income-tax");
  const idxAl = ids.indexOf("aids-levy");
  const idxTotal = ids.indexOf("total-annual-tax");

  assert.ok(idxGross >= 0 && idx13c > idxGross && idxNetIt > idx13c && idxAl > idxNetIt && idxTotal > idxAl);

  const byId = new Map(sheet.rows.map((r) => [r.id, r]));
  assert.equal(byId.get("gross-income-tax")?.boxCode, "IT0");
  assert.equal(byId.get("gross-income-tax")?.label, "Gross income tax (25%)");
  assert.equal(byId.get("gross-income-tax")?.usdCopyValue, "7500.00");
  assert.equal(byId.get("sec-13c")?.usdCopyValue, "4000.00");
  assert.equal(byId.get("income-tax")?.usdCopyValue, "3500.00");
  assert.equal(byId.get("aids-levy")?.usdCopyValue, "105.00");
  assert.equal(byId.get("total-annual-tax")?.usdCopyValue, "3605.00");
  assert.ok(sheet.checklist.some((item) => item.includes("Section 13C expenditure invoices")));
});

test("buildTarmsFilingSheet exposes QPD3 instalment & cumulative %, 50:50 excess transfer, CRD box, separated WHT boxes, and TaRMS disclaimer", () => {
  const input: QpdStoredInput = {
    usd_sales: 100000,
    zig_sales: 0,
    usd_expenses: emptyExpenses(),
    zig_expenses: emptyExpenses(),
    exchange_rate: 26.8,
    tax_rate: 0.25,
    aids_levy_rate: 0.03,
    quarter: 3,
    previous_qpds_paid_usd: 0,
    previous_qpds_paid_zig: 0,
    assessed_loss_usd: 0,
    assessed_loss_zig: 0,
    other_tax_credits_usd: 500,
    other_tax_credits_zig: 0,
    other_tax_credit_reference: "DTR-01",
    withholding_credits_usd: 0,
    withholding_credits_zig: 0,
    withholding_section80_usd: 200,
    withholding_directors_fees_usd: 75,
    withholding_other_usd: 25,
    withholding_credit_reference: "WHT-2026-Q3",
  };
  const result = calculateQpd({ ...input, tax_year: 2026 });
  const sheet = buildTarmsFilingSheet(result, input, 2026);
  const byId = new Map(sheet.rows.map((r) => [r.id, r]));

  assert.match(byId.get("adj-income")?.hint ?? "", /excess USD income converted/i);
  assert.equal(byId.get("other-credits")?.boxCode, "CRD");
  assert.equal(byId.get("other-credits")?.usdCopyValue, "500.00");
  assert.match(byId.get("cum-target")?.hint ?? "", /30% of estimated annual tax; 65% cumulative target/i);
  assert.equal(byId.get("wht-sec80")?.boxCode, "WHT80");
  assert.equal(byId.get("wht-sec80")?.usdCopyValue, "200.00");
  assert.equal(byId.get("wht-directors")?.boxCode, "WHTDR");
  assert.equal(byId.get("wht-directors")?.usdCopyValue, "75.00");
  assert.equal(byId.get("wht")?.usdCopyValue, "25.00");
  assert.ok(sheet.checklist.some((c) => /not affiliated with ZIMRA/i.test(c)));
});

test("buildTarmsFilingSheet includes optional exchange-rate source, date, and origin", () => {
  const input: QpdStoredInput = {
    usd_sales: 40000,
    zig_sales: 1072000,
    usd_expenses: { cost_of_sales: 16000, salaries: 4000, other_expenses: 0, capital_allowances: 0 },
    zig_expenses: { cost_of_sales: 428800, salaries: 107200, other_expenses: 0, capital_allowances: 0 },
    exchange_rate: 26.8,
    exchange_rate_source: "RBZ interbank rate, Q3 average",
    exchange_rate_date: "2026-09-25",
    exchange_rate_origin: "user_entered",
    tax_rate: 0.25,
    aids_levy_rate: 0.03,
    quarter: 3,
    previous_qpds_paid_usd: 0,
    previous_qpds_paid_zig: 0,
    assessed_loss_usd: 0,
    assessed_loss_zig: 0,
    withholding_credits_usd: 0,
    withholding_credits_zig: 0,
  };
  const result = calculateQpd({ ...input, tax_year: 2026 });
  const sheet = buildTarmsFilingSheet(result, input, 2026);
  assert.equal(sheet.exchangeRateSource, "RBZ interbank rate, Q3 average");
  assert.equal(sheet.exchangeRateDate, "2026-09-25");
  assert.equal(sheet.exchangeRateOrigin, "user_entered");
  assert.equal(
    sheet.exchangeRateProvenance,
    "RBZ interbank rate, Q3 average · 2026-09-25 · User-entered"
  );
  const summary = formatTarmsClipboardSummary(sheet);
  assert.match(
    summary,
    /Exchange Rate: 1 USD = 26\.8 ZiG \(RBZ interbank rate, Q3 average · 2026-09-25 · User-entered\)/
  );

  const retrievedInput: QpdStoredInput = {
    ...input,
    exchange_rate_source: "RBZ interbank via TinyFish",
    exchange_rate_origin: "retrieved",
  };
  const retrievedSheet = buildTarmsFilingSheet(result, retrievedInput, 2026);
  assert.equal(
    retrievedSheet.exchangeRateProvenance,
    "RBZ interbank via TinyFish · 2026-09-25 · Retrieved"
  );
});


