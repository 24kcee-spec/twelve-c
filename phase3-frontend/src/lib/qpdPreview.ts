import { calculateQpd, getTaxRules, roundHalfUpCents } from "./zimraMath";
import {
  Business,
  CurrencyExpensesIn,
  CurrencyTaxAdjustmentsIn,
  emptyAdjustments,
  emptyExpenses,
  QpdCalculationCreate,
  QpdCalculationOut,
  QpdResultJson,
  QpdRuleMode,
  QuarterBreakdown,
} from "./types";

export interface PriorConfirmedSummary {
  previousPaidUsd: number;
  previousPaidZig: number;
  unconfirmedPriorQuarters: number[];
}

/**
 * Mirrors backend _sum_actual_paid_before_quarter: sums actual confirmed
 * payments for earlier quarters (< quarter) in the same tax_year, ignoring
 * unconfirmed calculations and reporting which earlier quarters still need
 * payment confirmation.
 */
export function computePriorConfirmedPaid(
  calculations: Pick<
    QpdCalculationOut,
    "tax_year" | "quarter" | "actual_usd_paid" | "actual_zig_paid" | "payment_confirmed_at" | "created_at" | "status"
  >[],
  taxYear: number,
  quarter: number
): PriorConfirmedSummary {
  let previousPaidUsd = 0;
  let previousPaidZig = 0;
  const unconfirmedSet = new Set<number>();

  // Match the backend: one authoritative active calculation per quarter.
  type PriorCalculation = Pick<
    QpdCalculationOut,
    "tax_year" | "quarter" | "actual_usd_paid" | "actual_zig_paid" | "payment_confirmed_at" | "created_at" | "status"
  >;
  const latestByQuarter = new Map<number, PriorCalculation>();
  for (const c of calculations) {
    if (c.tax_year !== taxYear || c.quarter >= quarter || (c.status ?? "active") !== "active") continue;
    const current = latestByQuarter.get(c.quarter);
    if (!current || Date.parse(c.created_at) > Date.parse(current.created_at)) {
      latestByQuarter.set(c.quarter, c);
    }
  }

  for (const [priorQuarter, c] of latestByQuarter) {
    if (c.payment_confirmed_at !== null) {
      previousPaidUsd += c.actual_usd_paid ?? 0;
      previousPaidZig += c.actual_zig_paid ?? 0;
    } else {
      unconfirmedSet.add(priorQuarter);
    }
  }

  return {
    previousPaidUsd: roundHalfUpCents(previousPaidUsd),
    previousPaidZig: roundHalfUpCents(previousPaidZig),
    unconfirmedPriorQuarters: Array.from(unconfirmedSet).sort((a, b) => a - b),
  };
}

export interface LivePreviewInput {
  taxYear: number;
  quarter: number;
  usdSales: number;
  zigSales: number;
  usdExpenses: CurrencyExpensesIn;
  zigExpenses: CurrencyExpensesIn;
  usdAdjustments?: CurrencyTaxAdjustmentsIn;
  zigAdjustments?: CurrencyTaxAdjustmentsIn;
  exchangeRate: number | null;
  taxRatePct: number | null;
  aidsLevyPct: number | null;
  assessedLossUsd: number;
  assessedLossZig: number;
  otherTaxCreditsUsd?: number;
  otherTaxCreditsZig?: number;
  otherTaxCreditReference?: string;
  withholdingCreditsUsd: number;
  withholdingCreditsZig: number;
  withholdingSection80Usd?: number;
  withholdingSection80Zig?: number;
  withholdingDirectorsFeesUsd?: number;
  withholdingDirectorsFeesZig?: number;
  withholdingOtherUsd?: number;
  withholdingOtherZig?: number;
  withholdingCreditReference?: string;
  sportsCreditUsd?: number;
  sportsCreditZig?: number;
  sportsActivityType?: "rural_sports_academy" | "registered_youth_development_programme";
  sportsProgrammeName?: string;
  sportsProgrammeRegistrationReference?: string;
  sportsRuralLocation?: string;
  sportsRuralAcademyQualificationConfirmed?: boolean;
  sportsExpenditureDate?: string;
  sportsPriorYearTaxCompliant?: boolean;
  sportsNssaCompliant?: boolean;
  sportsEvidenceReference?: string;
  sportsCorporateTaxpayerConfirmed?: boolean;
  sportsExchangeRateSource?: string;
  sportsCreditBroughtForwardUsd?: number;
  sportsCreditBroughtForwardZig?: number;
  sportsCreditBroughtForwardTaxYear?: number | null;
  sportsCreditBroughtForwardReference?: string;
  taxpayerCategory?: Business["taxpayer_category"];
  specialQpdCase?: Business["special_qpd_case"];
  registeredWithZimra?: boolean;
  notice58TradeType?: string | null;
  yearsInOperation?: number | null;
  manufacturingExportPercent?: number | null;
  calculations: QpdCalculationOut[];
}

export type LiveQpdPreviewResult =
  | {
      ok: true;
      result: QpdResultJson;
      capApplied: boolean;
      ruleMode: QpdRuleMode;
      quarterPercentage: number;
      effectiveTaxRatePct: number;
      previousPaidUsd: number;
      previousPaidZig: number;
      unconfirmedPriorQuarters: number[];
      totalSalesUsdEq: number;
      totalDeductionsUsdEq: number;
    }
  | {
      ok: false;
      reason: string;
    };

export function computeEffectiveTaxRatePct(taxRatePct: number, aidsLevyPct: number): number {
  return taxRatePct * (1 + aidsLevyPct / 100);
}

export function resolveDefaultExchangeRatePrefill(
  business?: Pick<Business, "default_exchange_rate"> | null
): number | null {
  const rate = business?.default_exchange_rate;
  return rate !== undefined && Number.isFinite(rate) && rate > 0 ? rate : null;
}

export function resolveEffectiveExchangeRate(
  inputRate: number | null,
  business?: Pick<Business, "default_exchange_rate" | "special_qpd_case"> | null,
  isNotice58?: boolean
): number | null {
  if (inputRate !== null && Number.isFinite(inputRate) && inputRate > 0) {
    return inputRate;
  }
  if (isNotice58 || business?.special_qpd_case === "notice58_unregistered_trade") {
    return resolveDefaultExchangeRatePrefill(business) ?? 26.8;
  }
  return null;
}

export function resolveBroughtForwardTaxYear(
  taxYear: number,
  broughtForwardUsd: number,
  broughtForwardZig: number,
  currentValue: number | null
): number | null {
  if (taxYear <= 2026) return null;
  if (broughtForwardUsd > 0 || broughtForwardZig > 0) {
    return currentValue ?? taxYear - 1;
  }
  return currentValue;
}

export function computeLiveQpdPreview(input: LivePreviewInput): LiveQpdPreviewResult {
  try {
    // Fail closed when this tax year has no reviewed rule set; do not clone
    // another year's rates or filing dates.
    getTaxRules(input.taxYear);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : "Tax year is not configured." };
  }
  if (!Number.isInteger(input.quarter) || input.quarter < 1 || input.quarter > 4) {
    return { ok: false, reason: "Select a valid QPD quarter (1-4)." };
  }
  const isNotice58 = input.specialQpdCase === "notice58_unregistered_trade";
  const effectiveExchangeRate =
    input.exchangeRate !== null && Number.isFinite(input.exchangeRate) && input.exchangeRate > 0
      ? input.exchangeRate
      : isNotice58 && input.exchangeRate === null
        ? 26.8
        : null;
  if (effectiveExchangeRate === null || !Number.isFinite(effectiveExchangeRate) || !(effectiveExchangeRate > 0)) {
    return { ok: false, reason: "Exchange rate must be greater than zero to preview." };
  }
  if (input.taxRatePct === null || !Number.isFinite(input.taxRatePct) || input.taxRatePct < 0 || input.taxRatePct > 100) {
    return { ok: false, reason: "Tax rate must be between 0% and 100%." };
  }
  if (input.aidsLevyPct === null || !Number.isFinite(input.aidsLevyPct) || input.aidsLevyPct < 0 || input.aidsLevyPct > 100) {
    return { ok: false, reason: "AIDS levy must be between 0% and 100%." };
  }
  if (!Number.isFinite(input.usdSales) || !Number.isFinite(input.zigSales)) {
    return { ok: false, reason: "Enter valid finite sales figures to preview." };
  }
  if (input.usdSales < 0 || input.zigSales < 0) {
    return { ok: false, reason: "Sales figures cannot be negative." };
  }

  const prior = computePriorConfirmedPaid(input.calculations, input.taxYear, input.quarter);

  const usdAdjustments = input.usdAdjustments ?? emptyAdjustments();
  const zigAdjustments = input.zigAdjustments ?? emptyAdjustments();

  try {
    const result = calculateQpd({
      usd_sales: input.usdSales,
      zig_sales: input.zigSales,
      tax_year: input.taxYear,
      usd_expenses: input.usdExpenses,
      zig_expenses: input.zigExpenses,
      usd_adjustments: usdAdjustments,
      zig_adjustments: zigAdjustments,
      exchange_rate: effectiveExchangeRate,
      tax_rate: input.taxRatePct / 100,
      aids_levy_rate: input.aidsLevyPct / 100,
      quarter: input.quarter,
      previous_qpds_paid_usd: prior.previousPaidUsd,
      previous_qpds_paid_zig: prior.previousPaidZig,
      assessed_loss_usd: input.assessedLossUsd,
      assessed_loss_zig: input.assessedLossZig,
      other_tax_credits_usd: input.otherTaxCreditsUsd ?? 0,
      other_tax_credits_zig: input.otherTaxCreditsZig ?? 0,
      other_tax_credit_reference: input.otherTaxCreditReference?.trim() || null,
      withholding_credits_usd: input.withholdingCreditsUsd,
      withholding_credits_zig: input.withholdingCreditsZig,
      withholding_section80_usd: input.withholdingSection80Usd,
      withholding_section80_zig: input.withholdingSection80Zig,
      withholding_directors_fees_usd: input.withholdingDirectorsFeesUsd,
      withholding_directors_fees_zig: input.withholdingDirectorsFeesZig,
      withholding_other_usd: input.withholdingOtherUsd,
      withholding_other_zig: input.withholdingOtherZig,
      withholding_credit_reference: input.withholdingCreditReference?.trim() || null,
      sports_expenditure_credit_usd: input.sportsCreditUsd ?? 0,
      sports_expenditure_credit_zig: input.sportsCreditZig ?? 0,
      sports_activity_type: input.sportsActivityType ?? null,
      sports_programme_name: input.sportsProgrammeName ?? null,
      sports_programme_registration_reference: input.sportsProgrammeRegistrationReference ?? null,
      sports_rural_location: input.sportsRuralLocation ?? null,
      sports_rural_academy_qualification_confirmed: Boolean(input.sportsRuralAcademyQualificationConfirmed),
      sports_expenditure_date: input.sportsExpenditureDate ?? null,
      sports_prior_year_tax_compliant: Boolean(input.sportsPriorYearTaxCompliant),
      sports_nssa_compliant: Boolean(input.sportsNssaCompliant),
      sports_evidence_reference: input.sportsEvidenceReference ?? null,
      sports_corporate_taxpayer_confirmed: Boolean(input.sportsCorporateTaxpayerConfirmed),
      sports_exchange_rate_source: input.sportsExchangeRateSource,
      sports_credit_brought_forward_usd: input.sportsCreditBroughtForwardUsd ?? 0,
      sports_credit_brought_forward_zig: input.sportsCreditBroughtForwardZig ?? 0,
      sports_credit_brought_forward_tax_year: input.sportsCreditBroughtForwardTaxYear ?? null,
      sports_credit_brought_forward_reference: input.sportsCreditBroughtForwardReference ?? null,
      taxpayer_category: input.taxpayerCategory ?? "company_or_trust",
      special_qpd_case: input.specialQpdCase ?? "standard",
      registered_with_zimra: input.registeredWithZimra ?? true,
      notice58_trade_type: input.notice58TradeType ?? null,
      years_in_operation: input.yearsInOperation ?? null,
      manufacturing_export_percent: input.manufacturingExportPercent ?? null,
    });

    const totalSalesUsdEq =
      Math.max(0, input.usdSales - usdAdjustments.exempt_income + usdAdjustments.recoupments) +
      Math.max(0, input.zigSales - zigAdjustments.exempt_income + zigAdjustments.recoupments) / effectiveExchangeRate;
    const sumNetDed = (e: CurrencyExpensesIn, a: CurrencyTaxAdjustmentsIn) => {
      const addbacks = a.depreciation + a.unapproved_donations + a.entertainment + a.fines_penalties;
      return (
        Math.max(0, e.cost_of_sales) +
        Math.max(0, e.salaries) +
        Math.max(0, e.other_expenses - addbacks) +
        Math.max(0, a.finance_costs) +
        Math.max(0, a.scrapping_allowance) +
        Math.max(0, e.capital_allowances)
      );
    };
    const totalDeductionsUsdEq =
      sumNetDed(input.usdExpenses, usdAdjustments) +
      sumNetDed(input.zigExpenses, zigAdjustments) / effectiveExchangeRate;

    const ruleMode = result.rule_mode ?? (totalSalesUsdEq > 0 && result.usd_ratio > 0.5 ? "50_50_basis" : totalSalesUsdEq > 0 ? "currency_of_trade" : "zero_income");
    const capApplied = ruleMode === "50_50_basis";
    const quarterPercentage =
      result.quarter_percentage ??
      (ruleMode === "notice58_fixed_quarterly"
        ? 0.25
        : getTaxRules(input.taxYear).qpdRules[input.quarter].installmentPercentage);

    return {
      ok: true,
      result,
      capApplied,
      ruleMode,
      quarterPercentage,
      effectiveTaxRatePct: computeEffectiveTaxRatePct(input.taxRatePct, input.aidsLevyPct),
      previousPaidUsd: prior.previousPaidUsd,
      previousPaidZig: prior.previousPaidZig,
      unconfirmedPriorQuarters: prior.unconfirmedPriorQuarters,
      totalSalesUsdEq,
      totalDeductionsUsdEq,
    };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : "Enter valid figures to preview.",
    };
  }
}

export interface ParsedMonthlyRow {
  month: number; // 1..12
  usdAmount: number;
  zigAmount: number;
}

export type ParseCsvResult =
  | {
      ok: true;
      rows: ParsedMonthlyRow[];
      totalUsd: number;
      totalZig: number;
      warnings: string[];
    }
  | {
      ok: false;
      error: string;
    };

const MONTH_ALIASES: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function detectDelimiter(lines: string[]): string {
  const sample = lines[0] ?? "";
  const tabCount = (sample.match(/\t/g) ?? []).length;
  const semiCount = (sample.match(/;/g) ?? []).length;
  const commaCount = (sample.match(/,/g) ?? []).length;
  if (tabCount > 0 && tabCount >= semiCount && tabCount >= commaCount) return "\t";
  if (semiCount > commaCount) return ";";
  return ",";
}

function parseMonthToken(raw: string): number | null {
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!cleaned) return null;
  if (cleaned in MONTH_ALIASES) return MONTH_ALIASES[cleaned];
  const mMatch = cleaned.match(/^m?(\d{1,2})$/);
  if (mMatch) {
    const num = parseInt(mMatch[1], 10);
    if (num >= 1 && num <= 12) return num;
  }
  return null;
}

function parseAmountCell(raw: string | undefined): number | null {
  if (raw === undefined) return 0;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "-" || trimmed === "—") return 0;
  const cleaned = trimmed
    .replace(/^(us\$|usd|zig|zwg|\$)\s*/i, "")
    .replace(/\s*(usd|zig|zwg)$/i, "")
    .replace(/,/g, "")
    .replace(/\s+/g, "");
  if (!cleaned) return 0;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  return n;
}

function isHeaderRow(cells: string[]): boolean {
  const joined = cells.join(" ").toLowerCase();
  return (
    joined.includes("month") ||
    joined.includes("usd") ||
    joined.includes("zig") ||
    joined.includes("zwg") ||
    joined.includes("period") ||
    joined.includes("sales")
  );
}

/**
 * Parses pasted CSV/TSV spreadsheet monthly sales into normalized month rows.
 * Supports:
 * - Optional header row (`Month, USD, ZiG` or `Month, USD, ZWG`)
 * - Delimiters: comma, semicolon, or tab (for Excel / Google Sheets copy-paste)
 * - Month column (`Jan`..`Dec`, `1`..`12`, `M1`..`M12`) OR 2-column `USD, ZiG`
 */
export function parseMonthlySalesCsv(text: string): ParseCsvResult {
  const rawLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length === 0) {
    return { ok: false, error: "Paste CSV rows or choose a .csv file first." };
  }

  const delimiter = detectDelimiter(rawLines);
  let startIndex = 0;
  let monthCol = 0;
  let usdCol = 1;
  let zigCol = 2;
  let hasExplicitMonthCol = true;

  const firstCells = splitDelimitedLine(rawLines[0], delimiter);
  if (isHeaderRow(firstCells)) {
    startIndex = 1;
    const lower = firstCells.map((c) => c.toLowerCase());
    const foundMonth = lower.findIndex((c) => c.includes("month") || c.includes("period"));
    const foundUsd = lower.findIndex((c) => c.includes("usd") || c.includes("us$"));
    const foundZig = lower.findIndex((c) => c.includes("zig") || c.includes("zwg"));

    if (foundMonth >= 0) {
      monthCol = foundMonth;
      hasExplicitMonthCol = true;
    } else if (foundUsd === 0) {
      hasExplicitMonthCol = false;
    }

    if (foundUsd >= 0) usdCol = foundUsd;
    else usdCol = hasExplicitMonthCol ? 1 : 0;

    if (foundZig >= 0) zigCol = foundZig;
    else zigCol = usdCol + 1;
  } else if (parseMonthToken(firstCells[0] ?? "") === null) {
    hasExplicitMonthCol = false;
    usdCol = 0;
    zigCol = 1;
  }

  const dataLines = rawLines.slice(startIndex);
  if (dataLines.length === 0) {
    return { ok: false, error: "Only a header row was found. Include at least one month of figures." };
  }

  const rowsByMonth = new Map<number, ParsedMonthlyRow>();
  const warnings: string[] = [];

  for (let i = 0; i < dataLines.length; i++) {
    const lineNum = startIndex + i + 1;
    const cells = splitDelimitedLine(dataLines[i], delimiter);

    let month: number;
    if (hasExplicitMonthCol) {
      const parsedMonth = parseMonthToken(cells[monthCol] ?? "");
      if (parsedMonth === null) {
        return {
          ok: false,
          error: `Row ${lineNum}: unrecognized month "${cells[monthCol] ?? ""}". Use Jan–Dec or 1–12.`,
        };
      }
      month = parsedMonth;
    } else {
      month = i + 1;
      if (month > 12) {
        warnings.push("Ignored rows past month 12 (December).");
        break;
      }
    }

    const usd = parseAmountCell(cells[usdCol]);
    const zig = parseAmountCell(cells[zigCol]);
    if (usd === null) {
      return { ok: false, error: `Row ${lineNum}: invalid USD amount "${cells[usdCol] ?? ""}".` };
    }
    if (zig === null) {
      return { ok: false, error: `Row ${lineNum}: invalid ZiG amount "${cells[zigCol] ?? ""}".` };
    }
    if (usd < 0 || zig < 0) {
      return { ok: false, error: `Row ${lineNum}: sales amounts cannot be negative.` };
    }

    if (rowsByMonth.has(month)) {
      warnings.push(`Duplicate entry for month ${month}; used the later row.`);
    }
    rowsByMonth.set(month, {
      month,
      usdAmount: roundHalfUpCents(usd),
      zigAmount: roundHalfUpCents(zig),
    });
  }

  const rows = Array.from(rowsByMonth.values()).sort((a, b) => a.month - b.month);
  if (rows.length === 0) {
    return { ok: false, error: "No monthly rows could be parsed." };
  }

  const totalUsd = roundHalfUpCents(rows.reduce((s, r) => s + r.usdAmount, 0));
  const totalZig = roundHalfUpCents(rows.reduce((s, r) => s + r.zigAmount, 0));

  return { ok: true, rows, totalUsd, totalZig, warnings };
}

export interface RevisePrefill {
  taxYear: number;
  quarter: number;
  quarterLabel: string;
  usdSales: number;
  zigSales: number;
  usdExpenses: CurrencyExpensesIn;
  zigExpenses: CurrencyExpensesIn;
  usdAdjustments: CurrencyTaxAdjustmentsIn;
  zigAdjustments: CurrencyTaxAdjustmentsIn;
  exchangeRate: number;
  exchangeRateSource: string;
  exchangeRateDate: string;
  exchangeRateOrigin: "user_entered" | "retrieved";
  taxRatePct: number;
  aidsLevyPct: number;
  assessedLossUsd: number;
  assessedLossZig: number;
  otherTaxCreditsUsd: number;
  otherTaxCreditsZig: number;
  otherTaxCreditReference: string;
  withholdingCreditsUsd: number;
  withholdingCreditsZig: number;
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
  confirmedPayment: { actualUsdPaid: number; actualZigPaid: number } | null;
}

export function buildRevisePrefill(
  calc: QpdCalculationOut,
  business?: Pick<Business, "default_exchange_rate" | "default_tax_rate" | "default_aids_levy_rate"> | null
): RevisePrefill {
  const inp = calc.input_json;
  const hasSplitWhtUsd =
    inp.withholding_section80_usd !== undefined ||
    inp.withholding_directors_fees_usd !== undefined ||
    inp.withholding_other_usd !== undefined;
  const hasSplitWhtZig =
    inp.withholding_section80_zig !== undefined ||
    inp.withholding_directors_fees_zig !== undefined ||
    inp.withholding_other_zig !== undefined;
  return {
    taxYear: calc.tax_year,
    quarter: calc.quarter,
    quarterLabel: calc.quarter_label,
    usdSales: inp.usd_sales,
    zigSales: inp.zig_sales,
    usdExpenses: { ...emptyExpenses(), ...inp.usd_expenses },
    zigExpenses: { ...emptyExpenses(), ...inp.zig_expenses },
    usdAdjustments: { ...emptyAdjustments(), ...inp.usd_adjustments },
    zigAdjustments: { ...emptyAdjustments(), ...inp.zig_adjustments },
    exchangeRate: inp.exchange_rate ?? business?.default_exchange_rate ?? 26.8,
    exchangeRateSource: inp.exchange_rate_source ?? "",
    exchangeRateDate: inp.exchange_rate_date ?? "",
    exchangeRateOrigin: inp.exchange_rate_origin === "retrieved" ? "retrieved" : "user_entered",
    taxRatePct: (inp.tax_rate ?? business?.default_tax_rate ?? 0.25) * 100,
    aidsLevyPct: (inp.aids_levy_rate ?? business?.default_aids_levy_rate ?? 0.03) * 100,
    assessedLossUsd: inp.assessed_loss_usd ?? 0,
    assessedLossZig: inp.assessed_loss_zig ?? 0,
    otherTaxCreditsUsd: inp.other_tax_credits_usd ?? 0,
    otherTaxCreditsZig: inp.other_tax_credits_zig ?? 0,
    otherTaxCreditReference: inp.other_tax_credit_reference ?? "",
    withholdingCreditsUsd: inp.withholding_credits_usd ?? 0,
    withholdingCreditsZig: inp.withholding_credits_zig ?? 0,
    withholdingSection80Usd: inp.withholding_section80_usd ?? 0,
    withholdingSection80Zig: inp.withholding_section80_zig ?? 0,
    withholdingDirectorsFeesUsd: inp.withholding_directors_fees_usd ?? 0,
    withholdingDirectorsFeesZig: inp.withholding_directors_fees_zig ?? 0,
    withholdingOtherUsd: hasSplitWhtUsd ? (inp.withholding_other_usd ?? 0) : (inp.withholding_credits_usd ?? 0),
    withholdingOtherZig: hasSplitWhtZig ? (inp.withholding_other_zig ?? 0) : (inp.withholding_credits_zig ?? 0),
    withholdingCreditReference: inp.withholding_credit_reference ?? "",
    sportsCreditUsd: inp.sports_expenditure_credit_usd ?? 0,
    sportsCreditZig: inp.sports_expenditure_credit_zig ?? 0,
    sportsActivityType: (inp.sports_activity_type as RevisePrefill["sportsActivityType"]) ?? "",
    sportsProgrammeName: inp.sports_programme_name ?? "",
    sportsProgrammeRegistrationReference: inp.sports_programme_registration_reference ?? "",
    sportsRuralLocation: inp.sports_rural_location ?? "",
    sportsRuralAcademyQualificationConfirmed: inp.sports_rural_academy_qualification_confirmed ?? false,
    sportsExpenditureDate: inp.sports_expenditure_date ?? "",
    sportsPriorYearTaxCompliant: inp.sports_prior_year_tax_compliant ?? false,
    sportsNssaCompliant: inp.sports_nssa_compliant ?? false,
    sportsEvidenceReference: inp.sports_evidence_reference ?? "",
    sportsCorporateTaxpayerConfirmed: inp.sports_corporate_taxpayer_confirmed ?? false,
    sportsExchangeRateSource: inp.sports_exchange_rate_source ?? "",
    sportsCreditBroughtForwardUsd: inp.sports_credit_brought_forward_usd ?? 0,
    sportsCreditBroughtForwardZig: inp.sports_credit_brought_forward_zig ?? 0,
    sportsCreditBroughtForwardTaxYear: inp.sports_credit_brought_forward_tax_year ?? null,
    sportsCreditBroughtForwardReference: inp.sports_credit_brought_forward_reference ?? "",
    confirmedPayment:
      calc.payment_confirmed_at !== null
        ? {
            actualUsdPaid: calc.actual_usd_paid ?? 0,
            actualZigPaid: calc.actual_zig_paid ?? 0,
          }
        : null,
  };
}

/**
 * Identifies calculated quarters (> Q1) whose stored previous_paid_* differs
 * from the sum of currently confirmed prior-quarter payments.
 */
export function findStaleCarryForwardQuarters(quarters: QuarterBreakdown[]): number[] {
  const stale: number[] = [];
  for (const q of quarters) {
    if (!q.has_calculation || q.quarter <= 1) continue;
    let priorUsd = 0;
    let priorZig = 0;
    for (const prev of quarters) {
      if (prev.quarter < q.quarter && prev.has_calculation && prev.payment_confirmed_at) {
        priorUsd += prev.actual_usd_paid ?? 0;
        priorZig += prev.actual_zig_paid ?? 0;
      }
    }
    if (
      Math.abs((q.previous_paid_usd ?? 0) - priorUsd) > 0.02 ||
      Math.abs((q.previous_paid_zig ?? 0) - priorZig) > 0.02
    ) {
      stale.push(q.quarter);
    }
  }
  return stale.sort((a, b) => a - b);
}

/**
 * Detects stale carried-forward quarters directly from stored calculation records
 * for a given tax year (using latest-created calculation per quarter).
 */
export function findStaleCarryForwardQuartersFromCalculations(
  calculations: QpdCalculationOut[],
  taxYear: number
): number[] {
  const latestByQuarter = new Map<number, QpdCalculationOut>();
  for (const calc of calculations) {
    if (calc.tax_year !== taxYear || (calc.status ?? "active") !== "active") continue;
    const current = latestByQuarter.get(calc.quarter);
    if (!current || Date.parse(calc.created_at) > Date.parse(current.created_at)) {
      latestByQuarter.set(calc.quarter, calc);
    }
  }

  const stale: number[] = [];
  for (const [quarter, calc] of latestByQuarter) {
    if (quarter <= 1) continue;
    let priorUsd = 0;
    let priorZig = 0;
    for (const [prevQuarter, prev] of latestByQuarter) {
      if (prevQuarter < quarter && prev.payment_confirmed_at !== null) {
        priorUsd += prev.actual_usd_paid ?? 0;
        priorZig += prev.actual_zig_paid ?? 0;
      }
    }
    if (
      Math.abs((calc.result_json.previous_paid_usd ?? 0) - priorUsd) > 0.02 ||
      Math.abs((calc.result_json.previous_paid_zig ?? 0) - priorZig) > 0.02
    ) {
      stale.push(quarter);
    }
  }
  return stale.sort((a, b) => a - b);
}

/**
 * Rebuilds a QpdCalculationCreate payload from a stored calculation without
 * passing previous_qpds_paid_*, letting the API auto-sum latest confirmed
 * prior-quarter payments.
 */
export function buildRecalculationCreatePayload(calc: QpdCalculationOut): QpdCalculationCreate {
  const inp = calc.input_json;
  return {
    tax_year: calc.tax_year,
    quarter_label: calc.quarter_label || `QPD${calc.quarter}`,
    quarter: calc.quarter,
    usd_sales: inp.usd_sales,
    zig_sales: inp.zig_sales,
    usd_expenses: { ...emptyExpenses(), ...inp.usd_expenses },
    zig_expenses: { ...emptyExpenses(), ...inp.zig_expenses },
    usd_adjustments: { ...emptyAdjustments(), ...inp.usd_adjustments },
    zig_adjustments: { ...emptyAdjustments(), ...inp.zig_adjustments },
    exchange_rate: inp.exchange_rate,
    exchange_rate_source: inp.exchange_rate_source?.trim() || null,
    exchange_rate_date: inp.exchange_rate_date?.trim() || null,
    exchange_rate_origin: inp.exchange_rate_origin ?? null,
    assessed_loss_usd: inp.assessed_loss_usd ?? 0,
    assessed_loss_zig: inp.assessed_loss_zig ?? 0,
    other_tax_credits_usd: inp.other_tax_credits_usd ?? 0,
    other_tax_credits_zig: inp.other_tax_credits_zig ?? 0,
    other_tax_credit_reference: inp.other_tax_credit_reference?.trim() || null,
    withholding_credits_usd: inp.withholding_credits_usd ?? 0,
    withholding_credits_zig: inp.withholding_credits_zig ?? 0,
    withholding_section80_usd: inp.withholding_section80_usd,
    withholding_section80_zig: inp.withholding_section80_zig,
    withholding_directors_fees_usd: inp.withholding_directors_fees_usd,
    withholding_directors_fees_zig: inp.withholding_directors_fees_zig,
    withholding_other_usd: inp.withholding_other_usd,
    withholding_other_zig: inp.withholding_other_zig,
    withholding_credit_reference: inp.withholding_credit_reference?.trim() || null,
    sports_expenditure_credit_usd: calc.tax_year >= 2026 ? (inp.sports_expenditure_credit_usd ?? 0) : 0,
    sports_expenditure_credit_zig: calc.tax_year >= 2026 ? (inp.sports_expenditure_credit_zig ?? 0) : 0,
    sports_activity_type: inp.sports_activity_type ?? null,
    sports_programme_name: inp.sports_programme_name?.trim() || null,
    sports_programme_registration_reference: inp.sports_programme_registration_reference?.trim() || null,
    sports_rural_location: inp.sports_rural_location?.trim() || null,
    sports_rural_academy_qualification_confirmed: Boolean(inp.sports_rural_academy_qualification_confirmed),
    sports_expenditure_date: inp.sports_expenditure_date ?? null,
    sports_prior_year_tax_compliant: Boolean(inp.sports_prior_year_tax_compliant),
    sports_nssa_compliant: Boolean(inp.sports_nssa_compliant),
    sports_evidence_reference: inp.sports_evidence_reference?.trim() || null,
    sports_corporate_taxpayer_confirmed: Boolean(inp.sports_corporate_taxpayer_confirmed),
    sports_exchange_rate_source: inp.sports_exchange_rate_source?.trim() || undefined,
    sports_credit_brought_forward_usd: inp.sports_credit_brought_forward_usd ?? 0,
    sports_credit_brought_forward_zig: inp.sports_credit_brought_forward_zig ?? 0,
    sports_credit_brought_forward_tax_year: inp.sports_credit_brought_forward_tax_year ?? null,
    sports_credit_brought_forward_reference: inp.sports_credit_brought_forward_reference?.trim() || null,
  };
}

/**
 * Extracts a ZiG/USD interbank rate from structured or prose TinyFish output
 * without accidentally matching calendar day numbers (e.g. "10 Dec 2026")
 * or reference IDs.
 */
export function extractRbzExchangeRate(rawText: string): number | null {
  const cleaned = rawText
    // Strip ISO dates (2026-12-10) and slash/dot dates (10/12/2026, 10.12.2026)
    .replace(/\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/g, " ")
    .replace(/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/g, " ")
    // Strip "10 Dec 2026" and "Dec 10, 2026" style dates
    .replace(
      /\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)(?:,?\s+\d{2,4})?\b/gi,
      " "
    )
    .replace(
      /\b(?:jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{2,4})?\b/gi,
      " "
    )
    // Strip Run IDs and URLs
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\brun(?:[\s_-]*id)?\s*[:=]\s*[a-z0-9_-]+/gi, " ")
    .replace(/\b(?:1|1\.0+)\s*usd\s*=/gi, " ");

  const isPlausibleRate = (n: number) => Number.isFinite(n) && n > 1 && n < 10000;

  // 1. Explicit rate-labeled values (e.g., "rate": 26.8542, "interbank: 26.90", "26.85 ZiG/USD")
  const explicitPatterns = [
    /(?:interbank(?:_rate|\s+rate)?|exchange(?:_rate|\s+rate)?|mid(?:_rate|\s+rate)?|wbws|rate)["']?\s*[:=]\s*["']?(\d{1,4}(?:\.\d{1,6})?)/i,
    /(\d{1,4}(?:\.\d{1,6})?)\s*(?:zig|zwg)\s*(?:per|\/)\s*(?:1\s*)?usd/i,
    /usd\s*\/\s*(?:zig|zwg)\s*[:=]?\s*(\d{1,4}(?:\.\d{1,6})?)/i,
  ];
  for (const pattern of explicitPatterns) {
    const match = cleaned.match(pattern);
    if (match) {
      const candidate = Number(match[1]);
      if (isPlausibleRate(candidate)) return candidate;
    }
  }

  // 2. Fallback: look for decimal numbers (rates in RBZ tables almost always include decimals)
  const decimalMatches = cleaned.match(/\b\d{1,4}\.\d{1,6}\b/g) ?? [];
  for (const token of decimalMatches) {
    const candidate = Number(token);
    if (isPlausibleRate(candidate)) return candidate;
  }

  return null;
}


