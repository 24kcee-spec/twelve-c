import test from "node:test";
import assert from "node:assert/strict";
import { emptyAdjustments, emptyExpenses } from "./types";
import {
  buildQpdDraftStorageKey,
  buildValidationSummaryItems,
  isMeaningfulQpdDraft,
  parseQpdFormDraft,
  QPD_DRAFT_VERSION,
  QpdFormDraft,
} from "./qpdDraft";

function makeBlankDraft(): QpdFormDraft {
  return {
    version: QPD_DRAFT_VERSION,
    savedAt: "2026-12-08T12:00:00.000Z",
    quarterLabel: "",
    usdSales: 0,
    zigSales: 0,
    usdSalesDraft: "",
    zigSalesDraft: "",
    usdExpenses: emptyExpenses(),
    zigExpenses: emptyExpenses(),
    usdAdjustments: emptyAdjustments(),
    zigAdjustments: emptyAdjustments(),
    exchangeRateInput: "26.8",
    assessedLossUsd: 0,
    assessedLossZig: 0,
    otherTaxCreditsUsd: 0,
    otherTaxCreditsZig: 0,
    otherTaxCreditReference: "",
    withholdingSection80Usd: 0,
    withholdingSection80Zig: 0,
    withholdingDirectorsFeesUsd: 0,
    withholdingDirectorsFeesZig: 0,
    withholdingOtherUsd: 0,
    withholdingOtherZig: 0,
    withholdingCreditReference: "",
    sportsCreditUsd: 0,
    sportsCreditZig: 0,
    sportsActivityType: "",
    sportsProgrammeName: "",
    sportsProgrammeRegistrationReference: "",
    sportsRuralLocation: "",
    sportsRuralAcademyQualificationConfirmed: false,
    sportsExpenditureDate: "",
    sportsPriorYearTaxCompliant: false,
    sportsNssaCompliant: false,
    sportsEvidenceReference: "",
    sportsCorporateTaxpayerConfirmed: false,
    sportsExchangeRateSource: "",
    sportsCreditBroughtForwardUsd: 0,
    sportsCreditBroughtForwardZig: 0,
    sportsCreditBroughtForwardTaxYear: null,
    sportsCreditBroughtForwardReference: "",
  };
}

test("buildQpdDraftStorageKey scopes drafts by business, tax year and quarter", () => {
  assert.equal(
    buildQpdDraftStorageKey("biz-1", 2026, 2),
    "twelveC:draft:biz-1:2026:2"
  );
});

test("parseQpdFormDraft safely rejects corrupt JSON or wrong versions and normalizes numbers", () => {
  assert.equal(parseQpdFormDraft(null), null);
  assert.equal(parseQpdFormDraft("{not json"), null);
  assert.equal(parseQpdFormDraft(JSON.stringify({ version: 99 })), null);

  const parsed = parseQpdFormDraft(
    JSON.stringify({
      version: 1,
      usdSales: 12500,
      zigSales: -40,
      exchangeRateInput: "27.1",
      usdExpenses: { cost_of_sales: 3000, salaries: "bad" },
    })
  );
  assert.ok(parsed);
  assert.equal(parsed.usdSales, 12500);
  assert.equal(parsed.zigSales, 0);
  assert.equal(parsed.usdExpenses.cost_of_sales, 3000);
  assert.equal(parsed.usdExpenses.salaries, 0);
  assert.equal(parsed.exchangeRateInput, "27.1");
});

test("isMeaningfulQpdDraft ignores blank forms with only default exchange rate", () => {
  const blank = makeBlankDraft();
  assert.equal(isMeaningfulQpdDraft(blank, "26.8"), false);

  const editedRate = { ...blank, exchangeRateInput: "27.5" };
  assert.equal(isMeaningfulQpdDraft(editedRate, "26.8"), true);

  const editedSales = { ...blank, usdSales: 500, usdSalesDraft: "500" };
  assert.equal(isMeaningfulQpdDraft(editedSales, "26.8"), true);
});

test("buildValidationSummaryItems maps errors to exact section anchors", () => {
  const items = buildValidationSummaryItems({
    loadError: null,
    yearError: null,
    hasBlockingDuplicate: false,
    quarter: 1,
    taxYear: 2026,
    effectiveIncomeBlocked: false,
    hasInvalidPairInput: true,
    salesError: "Sales figures must be valid numbers of 0 or greater.",
    rateError: "Enter the quarterly average auction exchange rate before calculating.",
    adjustmentError: "Enter the withholding certificate or official statement reference.",
    otherTaxCreditsTotal: 0,
    otherTaxCreditReference: "",
    withholdingCreditsTotal: 120,
    withholdingCreditReference: "",
    sportsCreditZig: 0,
    sportsExchangeRateSource: "",
    livePreviewOk: false,
    livePreviewReason: null,
  });

  assert.deepEqual(
    items.map((i) => i.sectionId),
    ["exchange-rate", "income", "deductions", "withholding"]
  );
});

test("parseQpdFormDraft and isMeaningfulQpdDraft support optional exchange-rate provenance", () => {
  const parsed = parseQpdFormDraft(
    JSON.stringify({
      version: 1,
      exchangeRateInput: "26.8",
      exchangeRateSource: "RBZ interbank",
      exchangeRateDate: "2026-09-25",
      exchangeRateOrigin: "retrieved",
    })
  );
  assert.ok(parsed);
  assert.equal(parsed.exchangeRateSource, "RBZ interbank");
  assert.equal(parsed.exchangeRateDate, "2026-09-25");
  assert.equal(parsed.exchangeRateOrigin, "retrieved");
  assert.equal(isMeaningfulQpdDraft(parsed, "26.8"), true);

  const fallbackOrigin = parseQpdFormDraft(
    JSON.stringify({
      version: 1,
      exchangeRateInput: "26.8",
      exchangeRateOrigin: "unknown_value",
    })
  );
  assert.equal(fallbackOrigin?.exchangeRateOrigin, "user_entered");
  assert.equal(fallbackOrigin?.exchangeRateSource, "");
});
