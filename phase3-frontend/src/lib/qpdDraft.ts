import {
  CurrencyExpensesIn,
  CurrencyTaxAdjustmentsIn,
  emptyAdjustments,
  emptyExpenses,
} from "./types";

export const QPD_DRAFT_VERSION = 1 as const;

export interface QpdFormDraft {
  version: typeof QPD_DRAFT_VERSION;
  savedAt: string;
  quarterLabel: string;
  usdSales: number;
  zigSales: number;
  usdSalesDraft: string;
  zigSalesDraft: string;
  usdExpenses: CurrencyExpensesIn;
  zigExpenses: CurrencyExpensesIn;
  usdAdjustments: CurrencyTaxAdjustmentsIn;
  zigAdjustments: CurrencyTaxAdjustmentsIn;
  exchangeRateInput: string;
  exchangeRateSource?: string;
  exchangeRateDate?: string;
  exchangeRateOrigin?: "user_entered" | "retrieved";
  assessedLossUsd: number;
  assessedLossZig: number;
  otherTaxCreditsUsd: number;
  otherTaxCreditsZig: number;
  otherTaxCreditReference: string;
  withholdingSection80Usd: number;
  withholdingSection80Zig: number;
  withholdingDirectorsFeesUsd: number;
  withholdingDirectorsFeesZig: number;
  withholdingOtherUsd: number;
  withholdingOtherZig: number;
  withholdingCreditReference: string;
  sportsCreditUsd: number;
  sportsCreditZig: number;
  sportsActivityType: "rural_sports_academy" | "registered_youth_development_programme" | "";
  sportsProgrammeName: string;
  sportsProgrammeRegistrationReference: string;
  sportsRuralLocation: string;
  sportsRuralAcademyQualificationConfirmed: boolean;
  sportsExpenditureDate: string;
  sportsPriorYearTaxCompliant: boolean;
  sportsNssaCompliant: boolean;
  sportsEvidenceReference: string;
  sportsCorporateTaxpayerConfirmed: boolean;
  sportsExchangeRateSource: string;
  sportsCreditBroughtForwardUsd: number;
  sportsCreditBroughtForwardZig: number;
  sportsCreditBroughtForwardTaxYear: number | null;
  sportsCreditBroughtForwardReference: string;
}

export function buildQpdDraftStorageKey(
  businessId: string,
  taxYear: number,
  quarter: number
): string {
  return `twelveC:draft:${businessId}:${taxYear}:${quarter}`;
}

function asNonNegativeNumber(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
}

function asString(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function asBool(v: unknown): boolean {
  return v === true;
}

function normalizeExpenses(raw: unknown): CurrencyExpensesIn {
  const base = emptyExpenses();
  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Record<string, unknown>;
  return {
    cost_of_sales: asNonNegativeNumber(obj.cost_of_sales),
    salaries: asNonNegativeNumber(obj.salaries),
    other_expenses: asNonNegativeNumber(obj.other_expenses),
    capital_allowances: asNonNegativeNumber(obj.capital_allowances),
  };
}

function normalizeAdjustments(raw: unknown): CurrencyTaxAdjustmentsIn {
  const base = emptyAdjustments();
  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Record<string, unknown>;
  return {
    depreciation: asNonNegativeNumber(obj.depreciation),
    unapproved_donations: asNonNegativeNumber(obj.unapproved_donations),
    entertainment: asNonNegativeNumber(obj.entertainment),
    fines_penalties: asNonNegativeNumber(obj.fines_penalties),
    recoupments: asNonNegativeNumber(obj.recoupments),
    exempt_income: asNonNegativeNumber(obj.exempt_income),
    finance_costs: asNonNegativeNumber(obj.finance_costs),
    scrapping_allowance: asNonNegativeNumber(obj.scrapping_allowance),
  };
}

export function parseQpdFormDraft(raw: string | null): QpdFormDraft | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object" || parsed.version !== QPD_DRAFT_VERSION) {
      return null;
    }
    const activity = parsed.sportsActivityType;
    const sportsActivityType =
      activity === "rural_sports_academy" ||
      activity === "registered_youth_development_programme"
        ? activity
        : "";
    const bfYear =
      typeof parsed.sportsCreditBroughtForwardTaxYear === "number" &&
      Number.isInteger(parsed.sportsCreditBroughtForwardTaxYear)
        ? parsed.sportsCreditBroughtForwardTaxYear
        : null;
    return {
      version: QPD_DRAFT_VERSION,
      savedAt: asString(parsed.savedAt),
      quarterLabel: asString(parsed.quarterLabel),
      usdSales: asNonNegativeNumber(parsed.usdSales),
      zigSales: asNonNegativeNumber(parsed.zigSales),
      usdSalesDraft: asString(parsed.usdSalesDraft),
      zigSalesDraft: asString(parsed.zigSalesDraft),
      usdExpenses: normalizeExpenses(parsed.usdExpenses),
      zigExpenses: normalizeExpenses(parsed.zigExpenses),
      usdAdjustments: normalizeAdjustments(parsed.usdAdjustments),
      zigAdjustments: normalizeAdjustments(parsed.zigAdjustments),
      exchangeRateInput: asString(parsed.exchangeRateInput),
      exchangeRateSource: asString(parsed.exchangeRateSource),
      exchangeRateDate: asString(parsed.exchangeRateDate),
      exchangeRateOrigin:
        parsed.exchangeRateOrigin === "retrieved" ? "retrieved" : "user_entered",
      assessedLossUsd: asNonNegativeNumber(parsed.assessedLossUsd),
      assessedLossZig: asNonNegativeNumber(parsed.assessedLossZig),
      otherTaxCreditsUsd: asNonNegativeNumber(parsed.otherTaxCreditsUsd),
      otherTaxCreditsZig: asNonNegativeNumber(parsed.otherTaxCreditsZig),
      otherTaxCreditReference: asString(parsed.otherTaxCreditReference),
      withholdingSection80Usd: asNonNegativeNumber(parsed.withholdingSection80Usd),
      withholdingSection80Zig: asNonNegativeNumber(parsed.withholdingSection80Zig),
      withholdingDirectorsFeesUsd: asNonNegativeNumber(parsed.withholdingDirectorsFeesUsd),
      withholdingDirectorsFeesZig: asNonNegativeNumber(parsed.withholdingDirectorsFeesZig),
      withholdingOtherUsd: asNonNegativeNumber(parsed.withholdingOtherUsd),
      withholdingOtherZig: asNonNegativeNumber(parsed.withholdingOtherZig),
      withholdingCreditReference: asString(parsed.withholdingCreditReference),
      sportsCreditUsd: asNonNegativeNumber(parsed.sportsCreditUsd),
      sportsCreditZig: asNonNegativeNumber(parsed.sportsCreditZig),
      sportsActivityType,
      sportsProgrammeName: asString(parsed.sportsProgrammeName),
      sportsProgrammeRegistrationReference: asString(parsed.sportsProgrammeRegistrationReference),
      sportsRuralLocation: asString(parsed.sportsRuralLocation),
      sportsRuralAcademyQualificationConfirmed: asBool(parsed.sportsRuralAcademyQualificationConfirmed),
      sportsExpenditureDate: asString(parsed.sportsExpenditureDate),
      sportsPriorYearTaxCompliant: asBool(parsed.sportsPriorYearTaxCompliant),
      sportsNssaCompliant: asBool(parsed.sportsNssaCompliant),
      sportsEvidenceReference: asString(parsed.sportsEvidenceReference),
      sportsCorporateTaxpayerConfirmed: asBool(parsed.sportsCorporateTaxpayerConfirmed),
      sportsExchangeRateSource: asString(parsed.sportsExchangeRateSource),
      sportsCreditBroughtForwardUsd: asNonNegativeNumber(parsed.sportsCreditBroughtForwardUsd),
      sportsCreditBroughtForwardZig: asNonNegativeNumber(parsed.sportsCreditBroughtForwardZig),
      sportsCreditBroughtForwardTaxYear: bfYear,
      sportsCreditBroughtForwardReference: asString(parsed.sportsCreditBroughtForwardReference),
    };
  } catch {
    return null;
  }
}

export function isMeaningfulQpdDraft(
  draft: QpdFormDraft,
  defaultRateString = ""
): boolean {
  if (draft.quarterLabel.trim() !== "") return true;
  if (draft.usdSales > 0 || draft.zigSales > 0) return true;
  if (draft.usdSalesDraft.trim() !== "" || draft.zigSalesDraft.trim() !== "") return true;
  if (Object.values(draft.usdExpenses).some((v) => v > 0)) return true;
  if (Object.values(draft.zigExpenses).some((v) => v > 0)) return true;
  if (Object.values(draft.usdAdjustments).some((v) => v > 0)) return true;
  if (Object.values(draft.zigAdjustments).some((v) => v > 0)) return true;
  if (draft.assessedLossUsd > 0 || draft.assessedLossZig > 0) return true;
  if (
    draft.otherTaxCreditsUsd > 0 ||
    draft.otherTaxCreditsZig > 0 ||
    draft.otherTaxCreditReference.trim() !== ""
  ) {
    return true;
  }
  if (
    draft.withholdingSection80Usd > 0 ||
    draft.withholdingSection80Zig > 0 ||
    draft.withholdingDirectorsFeesUsd > 0 ||
    draft.withholdingDirectorsFeesZig > 0 ||
    draft.withholdingOtherUsd > 0 ||
    draft.withholdingOtherZig > 0 ||
    draft.withholdingCreditReference.trim() !== ""
  ) {
    return true;
  }
  if (
    draft.sportsCreditUsd > 0 ||
    draft.sportsCreditZig > 0 ||
    draft.sportsCreditBroughtForwardUsd > 0 ||
    draft.sportsCreditBroughtForwardZig > 0 ||
    draft.sportsProgrammeName.trim() !== "" ||
    draft.sportsEvidenceReference.trim() !== ""
  ) {
    return true;
  }
  if (
    (draft.exchangeRateSource ?? "").trim() !== "" ||
    (draft.exchangeRateDate ?? "").trim() !== ""
  ) {
    return true;
  }
  const trimmedRate = draft.exchangeRateInput.trim();
  if (trimmedRate !== "" && trimmedRate !== defaultRateString.trim()) {
    return true;
  }
  return false;
}

export interface ValidationSummaryItem {
  id: string;
  sectionId: string;
  label: string;
  message: string;
}

export function buildValidationSummaryItems(params: {
  loadError: string | null;
  yearError: string | null;
  hasBlockingDuplicate: boolean;
  quarter: number;
  taxYear: number;
  effectiveIncomeBlocked: boolean;
  hasInvalidPairInput: boolean;
  salesError: string | null;
  rateError: string | null;
  adjustmentError: string | null;
  otherTaxCreditsTotal: number;
  otherTaxCreditReference: string;
  withholdingCreditsTotal: number;
  withholdingCreditReference: string;
  sportsCreditZig: number;
  sportsExchangeRateSource: string;
  livePreviewOk: boolean;
  livePreviewReason?: string | null;
}): ValidationSummaryItem[] {
  const items: ValidationSummaryItem[] = [];
  if (params.loadError) {
    items.push({
      id: "load",
      sectionId: "period",
      label: "Business data",
      message: params.loadError,
    });
  }
  if (params.yearError) {
    items.push({
      id: "tax-year",
      sectionId: "period",
      label: "Period",
      message: params.yearError,
    });
  }
  if (params.hasBlockingDuplicate) {
    items.push({
      id: "duplicate",
      sectionId: "period",
      label: "Period",
      message: `QPD${params.quarter} for ${params.taxYear} already exists — load it to revise or remove the duplicate.`,
    });
  }
  if (params.rateError) {
    items.push({
      id: "exchange-rate",
      sectionId: "exchange-rate",
      label: "Exchange rate",
      message: params.rateError,
    });
  }
  if (params.effectiveIncomeBlocked) {
    items.push({
      id: "income-loading",
      sectionId: "income",
      label: "Income",
      message: "Finish editing or wait for monthly income figures to finish loading.",
    });
  }
  if (params.salesError) {
    items.push({
      id: "sales",
      sectionId: "income",
      label: "Income",
      message: params.salesError,
    });
  }
  if (params.hasInvalidPairInput) {
    items.push({
      id: "pair-invalid",
      sectionId: "deductions",
      label: "Amounts",
      message: "Fix the negative or invalid numeric amounts highlighted below.",
    });
  }
  if (params.adjustmentError) {
    let sectionId = "adjustments";
    let label = "Adjustments";
    if (
      params.withholdingCreditsTotal > 0 &&
      !params.withholdingCreditReference.trim() &&
      params.adjustmentError.toLowerCase().includes("withholding")
    ) {
      sectionId = "withholding";
      label = "Withholding";
    } else if (
      (params.otherTaxCreditsTotal > 0 &&
        !params.otherTaxCreditReference.trim() &&
        params.adjustmentError.toLowerCase().includes("relief")) ||
      (params.sportsCreditZig > 0 &&
        !params.sportsExchangeRateSource.trim() &&
        params.adjustmentError.toLowerCase().includes("section 13c"))
    ) {
      sectionId = "credits";
      label = "Tax credits";
    }
    items.push({
      id: "adjustment-error",
      sectionId,
      label,
      message: params.adjustmentError,
    });
  } else if (!params.livePreviewOk && params.livePreviewReason) {
    const reasonLower = params.livePreviewReason.toLowerCase();
    let sectionId = "period";
    let label = "Inputs";
    if (reasonLower.includes("exchange rate")) {
      sectionId = "exchange-rate";
      label = "Exchange rate";
    } else if (
      reasonLower.includes("section 13c") ||
      reasonLower.includes("sports") ||
      reasonLower.includes("nssa") ||
      reasonLower.includes("evidence")
    ) {
      sectionId = "credits";
      label = "Tax credits";
    } else if (reasonLower.includes("withholding")) {
      sectionId = "withholding";
      label = "Withholding";
    }
    items.push({
      id: "preview-block",
      sectionId,
      label,
      message: params.livePreviewReason,
    });
  }
  return items;
}
