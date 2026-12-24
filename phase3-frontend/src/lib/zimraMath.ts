import {
  AssetCategory,
  ComplianceCheck,
  ComplianceStatus,
  CurrencyExpensesIn,
  CurrencyTaxAdjustmentsIn,
  emptyAdjustments,
  QpdInstalmentOut,
  QpdResultJson,
  QpdRuleMode,
} from "./types";

export interface QpdRule {
  quarter: number;
  installmentPercentage: number;
  paymentDate: string;
  returnDate: string | null;
}

export interface TaxRuleSet {
  taxYear: number;
  ruleVersion: string;
  corporateTaxRate: number;
  aidsLevyRate: number;
  foreignCurrencyThreshold: number;
  qpdRules: Record<number, QpdRule>;
  qpdCumulativePercentages: Record<number, number>;
  qpdPaymentDates: Record<number, string>;
  qpdReturnDates: Record<number, string | null>;
}

function makeRuleSet(taxYear: number, ruleVersion: string): TaxRuleSet {
  const hasReturnDates = taxYear >= 2026;
  const qpdRules: Record<number, QpdRule> = {
    1: { quarter: 1, installmentPercentage: 0.1, paymentDate: "25 March", returnDate: hasReturnDates ? "20 March" : null },
    2: { quarter: 2, installmentPercentage: 0.25, paymentDate: "25 June", returnDate: hasReturnDates ? "20 June" : null },
    3: { quarter: 3, installmentPercentage: 0.3, paymentDate: "25 September", returnDate: hasReturnDates ? "20 September" : null },
    4: { quarter: 4, installmentPercentage: 0.35, paymentDate: "20 December", returnDate: hasReturnDates ? "15 December" : null },
  };
  return {
    taxYear,
    ruleVersion,
    corporateTaxRate: 0.25,
    aidsLevyRate: 0.03,
    foreignCurrencyThreshold: 0.5,
    qpdRules,
    qpdCumulativePercentages: { 1: 0.1, 2: 0.35, 3: 0.65, 4: 1.0 },
    qpdPaymentDates: {
      1: "25 March",
      2: "25 June",
      3: "25 September",
      4: "20 December",
    },
    qpdReturnDates: {
      1: hasReturnDates ? "20 March" : null,
      2: hasReturnDates ? "20 June" : null,
      3: hasReturnDates ? "20 September" : null,
      4: hasReturnDates ? "15 December" : null,
    },
  };
}

const TAX_RULE_REGISTRY: Record<number, TaxRuleSet> = {
  2025: makeRuleSet(2025, "2025.1"),
  2026: makeRuleSet(2026, "2026.2"),
};

export const MIN_SUPPORTED_TAX_YEAR = 2000;
export const MAX_SUPPORTED_TAX_YEAR = 2100;

export function getSupportedTaxYears(): number[] {
  return Object.keys(TAX_RULE_REGISTRY)
    .map(Number)
    .sort((a, b) => a - b);
}

export function isCarryForwardTaxYear(taxYear: number): boolean {
  return Number.isInteger(taxYear) && !(taxYear in TAX_RULE_REGISTRY) && taxYear >= MIN_SUPPORTED_TAX_YEAR && taxYear <= MAX_SUPPORTED_TAX_YEAR;
}

export function defaultTaxYear(): number {
  const currentYear = new Date().getFullYear();
  if (currentYear >= MIN_SUPPORTED_TAX_YEAR && currentYear <= MAX_SUPPORTED_TAX_YEAR) {
    return currentYear;
  }
  return Math.max(...Object.keys(TAX_RULE_REGISTRY).map(Number));
}

export function getTaxRules(taxYear: number): TaxRuleSet {
  if (!Number.isInteger(taxYear) || taxYear < MIN_SUPPORTED_TAX_YEAR || taxYear > MAX_SUPPORTED_TAX_YEAR) {
    throw new Error(
      `Invalid tax year ${taxYear}. Enter a whole tax year between ${MIN_SUPPORTED_TAX_YEAR} and ${MAX_SUPPORTED_TAX_YEAR}.`
    );
  }
  const rules = TAX_RULE_REGISTRY[taxYear];
  if (rules) return rules;
  const registeredYears = getSupportedTaxYears();
  const maxYear = registeredYears[registeredYears.length - 1];
  const minYear = registeredYears[0];
  if (taxYear > maxYear) {
    return makeRuleSet(taxYear, `${TAX_RULE_REGISTRY[maxYear].ruleVersion}-cf`);
  }
  return makeRuleSet(taxYear, `${TAX_RULE_REGISTRY[minYear].ruleVersion}-cf`);
}

export type TaxpayerCategory =
  | "company_or_trust" | "individual_trade" | "pension_fund"
  | "licensed_investor" | "special_mining_lease" | "mining_company_or_trust"
  | "boot_bot_operator" | "industrial_park_developer" | "tourist_development_zone_operator"
  | "manufacturing_exporter" | "special_economic_zone_operator";

export type SpecialQpdCase = "standard" | "migrated_transport_operator" | "migrated_professional" | "notice58_unregistered_trade";

const NOTICE58_FIXED_AMOUNTS: Record<string, number> = { spare_parts_dealer: 9000, car_dealer: 15000, groceries_kitchenware_merchandiser: 9000, fabric_merchandiser: 12000, clothing_merchandiser_or_boutique: 12000, hardware_operator: 15000, tourism_lodge: 5000 };

export function getNotice58FixedQpdAmount(taxYear: number, specialCase: SpecialQpdCase = "standard", registeredWithZimra = true, tradeType?: string | null): number | null {
  if (["migrated_transport_operator", "migrated_professional"].includes(specialCase) && taxYear < 2026) throw new Error("Migrated self-assessment QPD treatment applies from tax year 2026 onwards.");
  if (specialCase !== "notice58_unregistered_trade") {
    if (!registeredWithZimra && !["migrated_transport_operator", "migrated_professional"].includes(specialCase)) throw new Error("This unregistered profile has no configured fixed QPD amount. Register or apply for registration with ZIMRA, or obtain tax advice.");
    return null;
  }
  if (taxYear < 2026) throw new Error("Public Notice 58 fixed quarterly amounts apply from tax year 2026 onwards.");
  if (registeredWithZimra) throw new Error("The fixed Public Notice 58 amount applies only where the trader has not applied for or obtained ZIMRA registration by the QPD due date.");
  const amount = tradeType ? NOTICE58_FIXED_AMOUNTS[tradeType] : undefined;
  if (amount === undefined) throw new Error("Select the matching Public Notice 58 unregistered-trader category.");
  return amount;
}

const TAXPAYER_CATEGORIES: ReadonlySet<TaxpayerCategory> = new Set([
  "company_or_trust",
  "individual_trade",
  "pension_fund",
  "licensed_investor",
  "special_mining_lease",
  "mining_company_or_trust",
  "boot_bot_operator",
  "industrial_park_developer",
  "tourist_development_zone_operator",
  "manufacturing_exporter",
  "special_economic_zone_operator",
]);

const SPECIAL_QPD_CASES: ReadonlySet<SpecialQpdCase> = new Set([
  "standard",
  "migrated_transport_operator",
  "migrated_professional",
  "notice58_unregistered_trade",
]);

export function validateTaxpayerProfile(
  taxYear: number,
  category: TaxpayerCategory = "company_or_trust",
  specialCase: SpecialQpdCase = "standard",
  registeredWithZimra = true,
  notice58TradeType?: string | null,
  yearsInOperation?: number | null,
  manufacturingExportPercent?: number | null
): void {
  if (!TAXPAYER_CATEGORIES.has(category)) {
    throw new Error(`Unsupported taxpayer category: ${category}`);
  }
  if (!SPECIAL_QPD_CASES.has(specialCase)) {
    throw new Error(`Unsupported QPD special case: ${specialCase}`);
  }
  getTaxRules(taxYear);

  if (specialCase === "notice58_unregistered_trade") {
    getNotice58FixedQpdAmount(taxYear, specialCase, registeredWithZimra, notice58TradeType);
    return;
  }

  if (notice58TradeType !== null && notice58TradeType !== undefined && notice58TradeType !== "") {
    throw new Error("A Notice 58 trader category is only used with its fixed-QPD regime.");
  }
  if (!registeredWithZimra && !["migrated_transport_operator", "migrated_professional"].includes(specialCase)) {
    throw new Error("This unregistered profile has no configured fixed QPD amount. Register or apply for registration with ZIMRA, or obtain tax advice.");
  }
  if (["migrated_transport_operator", "migrated_professional"].includes(specialCase) && taxYear < 2026) {
    throw new Error("Migrated self-assessment QPD treatment applies from tax year 2026 onwards.");
  }
  if (taxYear < 2026 && !["company_or_trust", "individual_trade", "mining_company_or_trust"].includes(category)) {
    throw new Error(`The ${category} rate is not configured for tax year ${taxYear}.`);
  }
  const needsYears = ["licensed_investor", "boot_bot_operator", "industrial_park_developer", "tourist_development_zone_operator", "special_economic_zone_operator"].includes(category);
  if (needsYears && (!Number.isInteger(yearsInOperation) || (yearsInOperation ?? 0) < 1 || (yearsInOperation ?? 0) > 100)) {
    throw new Error("Enter the number of years in operation for this taxpayer category.");
  }
  if (category === "manufacturing_exporter" && (manufacturingExportPercent === null || manufacturingExportPercent === undefined || !Number.isFinite(manufacturingExportPercent) || manufacturingExportPercent < 0 || manufacturingExportPercent > 100)) {
    throw new Error("Enter the percentage of the manufacturer's output exported.");
  }
  if (category !== "manufacturing_exporter" && manufacturingExportPercent !== null && manufacturingExportPercent !== undefined) {
    throw new Error("Export percentage is only used for a manufacturing exporter.");
  }
}

export function resolveTaxpayerTaxRate(taxYear: number, category: TaxpayerCategory = "company_or_trust", yearsInOperation?: number | null, manufacturingExportPercent?: number | null, specialCase: SpecialQpdCase = "standard", registeredWithZimra = true, notice58TradeType?: string | null): number {
  validateTaxpayerProfile(taxYear, category, specialCase, registeredWithZimra, notice58TradeType, yearsInOperation, manufacturingExportPercent);
  if (getNotice58FixedQpdAmount(taxYear, specialCase, registeredWithZimra, notice58TradeType) !== null) throw new Error("This taxpayer uses a fixed quarterly amount under Public Notice 58, not a profit-based tax rate.");
  const years = yearsInOperation ?? 0;
  switch (category) {
    case "company_or_trust": case "individual_trade": case "mining_company_or_trust": return 0.25;
    case "pension_fund": case "special_mining_lease": return 0.15;
    case "licensed_investor": return years <= 5 ? 0 : 0.25;
    case "boot_bot_operator": if (years <= 5) return 0; if (years <= 10) return 0.15; throw new Error("The BOOT/BOT rate beyond the second five-year period is not configured; obtain a reviewed rate before calculating.");
    case "industrial_park_developer": case "tourist_development_zone_operator": return years <= 5 ? 0 : 0.25;
    case "special_economic_zone_operator": return years <= 5 ? 0 : 0.15;
    case "manufacturing_exporter": if ((manufacturingExportPercent ?? 0) >= 51) return 0.15; if ((manufacturingExportPercent ?? 0) >= 41) return 0.175; if ((manufacturingExportPercent ?? 0) >= 30) return 0.20; return 0.25;
    default: throw new Error(`No verified tax rate is configured for taxpayer category ${category}.`);
  }
}

function calculateSection13CExpenditure(data: EngineQpdInput, exchangeRate: number) {
  const spendUsd = data.sports_expenditure_credit_usd ?? 0, spendZig = data.sports_expenditure_credit_zig ?? 0;
  const openingUsd = data.sports_credit_brought_forward_usd ?? 0, openingZig = data.sports_credit_brought_forward_zig ?? 0;
  const amounts = [spendUsd, spendZig, openingUsd, openingZig];
  if (amounts.some((amount) => !Number.isFinite(amount) || amount < 0)) throw new Error("Section 13C expenditure and brought-forward balances must be finite and non-negative.");
  if (amounts.every((amount) => amount === 0)) return { eligibleUsd: 0, eligibleZig: 0, openingUsd: 0, openingZig: 0 };
  if (data.tax_year < 2026) throw new Error("Section 13C is available from the 2026 year of assessment.");
  const corporateCategories: TaxpayerCategory[] = ["company_or_trust", "pension_fund", "licensed_investor", "special_mining_lease", "mining_company_or_trust", "boot_bot_operator", "industrial_park_developer", "tourist_development_zone_operator", "manufacturing_exporter", "special_economic_zone_operator"];
  if (!corporateCategories.includes(data.taxpayer_category ?? "company_or_trust") || !data.sports_corporate_taxpayer_confirmed) throw new Error("Section 13C is only available to a corporate entity paying corporate tax on trade or investment income.");
  if (!(data.registered_with_zimra ?? true) || data.special_qpd_case === "notice58_unregistered_trade") throw new Error("Section 13C requires a registered taxpayer and is unavailable to a fixed-QPD unregistered trader.");
  if (!data.sports_prior_year_tax_compliant) throw new Error("Confirm that the taxpayer was tax compliant for the preceding year of assessment.");
  if (!data.sports_nssa_compliant) throw new Error("Confirm compliance with applicable NSSA requirements.");
  if (openingUsd > 0 || openingZig > 0) {
    if (data.tax_year === 2026) throw new Error("No Section 13C balance can be brought forward into the first eligible year, 2026.");
    if (data.sports_credit_brought_forward_tax_year !== data.tax_year - 1) throw new Error("A Section 13C balance may only be brought forward from the immediately preceding tax year.");
    if (!data.sports_credit_brought_forward_reference?.trim()) throw new Error("Enter the prior-year tax working-paper reference supporting the Section 13C balance.");
  }
  if (spendUsd > 0 || spendZig > 0) {
    const activity = data.sports_activity_type;
    if (activity !== "rural_sports_academy" && activity !== "registered_youth_development_programme") throw new Error("Select a rural sports academy or a registered youth development programme.");
    if (!data.sports_programme_name?.trim()) throw new Error("Enter the name of the rural sports academy or youth development programme.");
    if (activity === "rural_sports_academy") {
      if (!data.sports_rural_location?.trim()) throw new Error("Enter the Rural District Council area where the sports academy is located.");
      if (!data.sports_rural_academy_qualification_confirmed) throw new Error("Confirm that the academy is in a Rural District Council area and systematically trains, educates or develops athletes.");
    }
    if (activity === "registered_youth_development_programme" && !data.sports_programme_registration_reference?.trim()) throw new Error("Enter the Sports and Recreation Commission registration reference for the programme.");
    if (!data.sports_evidence_reference?.trim()) throw new Error("Enter a reference for evidence of qualifying expenditure furnished or retained for the Commissioner.");
    if (spendZig > 0 && !data.sports_exchange_rate_source?.trim()) {
      throw new Error("Enter the exchange-rate source used to convert ZiG qualifying expenditure against the US$10,000 cap.");
    }
    const date = data.sports_expenditure_date ?? ""; const parsedDate = new Date(`${date}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number(date.slice(0, 4)) !== data.tax_year || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) throw new Error("Enter a valid expenditure date within the selected tax year (YYYY-MM-DD).");
  }
  const totalUsdEq = spendUsd + spendZig / exchangeRate, factor = totalUsdEq > 10000 ? 10000 / totalUsdEq : 1;
  let eligibleUsd = roundHalfUpCents(spendUsd * factor), eligibleZig = roundHalfUpCents(spendZig * factor);
  let excess = eligibleUsd + eligibleZig / exchangeRate - 10000;
  if (excess > 0) { eligibleUsd = roundHalfUpCents(Math.max(0, eligibleUsd - Math.min(eligibleUsd, excess))); excess = eligibleUsd + eligibleZig / exchangeRate - 10000; if (excess > 0) eligibleZig = roundHalfUpCents(Math.max(0, eligibleZig - excess * exchangeRate)); }
  return { eligibleUsd, eligibleZig, openingUsd: roundHalfUpCents(openingUsd), openingZig: roundHalfUpCents(openingZig) };
}

export function roundHalfUpCents(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  const trimmed = Number(abs.toPrecision(15));
  const str = String(trimmed);
  if (str.includes("e") || str.includes("E")) {
    return sign * (Math.round(abs * 100) / 100);
  }
  const shifted = Number(str + "e2");
  return sign * Number(Math.floor(shifted + 0.5) + "e-2");
}

export interface WithholdingBreakdown {
  section80Usd: number;
  section80Zig: number;
  directorsUsd: number;
  directorsZig: number;
  otherUsd: number;
  otherZig: number;
  totalUsd: number;
  totalZig: number;
}

export function resolveWithholdingBreakdown(data: {
  withholding_credits_usd?: number;
  withholding_credits_zig?: number;
  withholding_section80_usd?: number;
  withholding_section80_zig?: number;
  withholding_directors_fees_usd?: number;
  withholding_directors_fees_zig?: number;
  withholding_other_usd?: number;
  withholding_other_zig?: number;
}): WithholdingBreakdown {
  const s80Usd = data.withholding_section80_usd ?? 0;
  const s80Zig = data.withholding_section80_zig ?? 0;
  const dirUsd = data.withholding_directors_fees_usd ?? 0;
  const dirZig = data.withholding_directors_fees_zig ?? 0;
  const othUsdRaw = data.withholding_other_usd ?? 0;
  const othZigRaw = data.withholding_other_zig ?? 0;
  const legUsd = data.withholding_credits_usd ?? 0;
  const legZig = data.withholding_credits_zig ?? 0;

  const all = [s80Usd, s80Zig, dirUsd, dirZig, othUsdRaw, othZigRaw, legUsd, legZig];
  if (all.some((v) => !Number.isFinite(v))) {
    throw new Error("Withholding tax figures must be valid finite numbers");
  }
  if (all.some((v) => v < 0)) {
    throw new Error("Withholding tax figures cannot be negative");
  }

  const hasSplitUsd =
    data.withholding_section80_usd !== undefined ||
    data.withholding_directors_fees_usd !== undefined ||
    data.withholding_other_usd !== undefined;
  const splitUsdSum = s80Usd + dirUsd + othUsdRaw;
  const useSplitUsd = hasSplitUsd && (splitUsdSum > 0 || legUsd === 0);

  const hasSplitZig =
    data.withholding_section80_zig !== undefined ||
    data.withholding_directors_fees_zig !== undefined ||
    data.withholding_other_zig !== undefined;
  const splitZigSum = s80Zig + dirZig + othZigRaw;
  const useSplitZig = hasSplitZig && (splitZigSum > 0 || legZig === 0);

  const otherUsd = useSplitUsd ? othUsdRaw : legUsd;
  const otherZig = useSplitZig ? othZigRaw : legZig;
  const totalUsd = useSplitUsd ? splitUsdSum : legUsd;
  const totalZig = useSplitZig ? splitZigSum : legZig;

  return {
    section80Usd: roundHalfUpCents(useSplitUsd ? s80Usd : 0),
    section80Zig: roundHalfUpCents(useSplitZig ? s80Zig : 0),
    directorsUsd: roundHalfUpCents(useSplitUsd ? dirUsd : 0),
    directorsZig: roundHalfUpCents(useSplitZig ? dirZig : 0),
    otherUsd: roundHalfUpCents(otherUsd),
    otherZig: roundHalfUpCents(otherZig),
    totalUsd: roundHalfUpCents(totalUsd),
    totalZig: roundHalfUpCents(totalZig),
  };
}

export interface EngineQpdInput {
  usd_sales: number;
  zig_sales: number;
  tax_year: number;
  usd_expenses: CurrencyExpensesIn;
  zig_expenses: CurrencyExpensesIn;
  usd_adjustments?: CurrencyTaxAdjustmentsIn;
  zig_adjustments?: CurrencyTaxAdjustmentsIn;
  exchange_rate: number;
  tax_rate: number;
  aids_levy_rate: number;
  quarter: number;
  previous_qpds_paid_usd: number;
  previous_qpds_paid_zig: number;
  assessed_loss_usd: number;
  assessed_loss_zig: number;
  other_tax_credits_usd?: number;
  other_tax_credits_zig?: number;
  other_tax_credit_reference?: string | null;
  withholding_credits_usd: number;
  withholding_credits_zig: number;
  withholding_section80_usd?: number;
  withholding_section80_zig?: number;
  withholding_directors_fees_usd?: number;
  withholding_directors_fees_zig?: number;
  withholding_other_usd?: number;
  withholding_other_zig?: number;
  withholding_credit_reference?: string | null;
  sports_expenditure_credit_usd?: number;
  sports_expenditure_credit_zig?: number;
  sports_activity_type?: "rural_sports_academy" | "registered_youth_development_programme" | null;
  sports_programme_name?: string | null;
  sports_programme_registration_reference?: string | null;
  sports_rural_location?: string | null;
  sports_rural_academy_qualification_confirmed?: boolean;
  sports_expenditure_date?: string | null;
  sports_prior_year_tax_compliant?: boolean;
  sports_nssa_compliant?: boolean;
  sports_evidence_reference?: string | null;
  sports_corporate_taxpayer_confirmed?: boolean;
  sports_exchange_rate_source?: string | null;
  sports_credit_brought_forward_usd?: number;
  sports_credit_brought_forward_zig?: number;
  sports_credit_brought_forward_tax_year?: number | null;
  sports_credit_brought_forward_reference?: string | null;
  taxpayer_category?: TaxpayerCategory;
  special_qpd_case?: SpecialQpdCase;
  registered_with_zimra?: boolean;
  notice58_trade_type?: string | null;
  years_in_operation?: number | null;
  manufacturing_export_percent?: number | null;
}

function validateCurrencyAdjustments(
  label: "USD" | "ZiG",
  sales: number,
  expenses: CurrencyExpensesIn,
  adj: CurrencyTaxAdjustmentsIn
): { rawIncome: number; rawDeductions: number } {
  const fields = [
    adj.depreciation,
    adj.unapproved_donations,
    adj.entertainment,
    adj.fines_penalties,
    adj.recoupments,
    adj.exempt_income,
    adj.finance_costs,
    adj.scrapping_allowance,
  ];
  if (fields.some((v) => !Number.isFinite(v))) {
    throw new Error(`${label} tax adjustment figures must be valid finite numbers`);
  }
  if (fields.some((v) => v < 0)) {
    throw new Error(`${label} tax adjustment figures cannot be negative`);
  }

  const addbacks =
    adj.depreciation + adj.unapproved_donations + adj.entertainment + adj.fines_penalties;
  if (addbacks > expenses.other_expenses) {
    throw new Error(
      `${label} non-deductible add-backs (${addbacks.toFixed(2)}) cannot exceed other expenses entered (${expenses.other_expenses.toFixed(2)})`
    );
  }
  if (adj.exempt_income > sales) {
    throw new Error(
      `${label} exempt income (${adj.exempt_income.toFixed(2)}) cannot exceed sales entered (${sales.toFixed(2)})`
    );
  }

  const rawIncome = sales - adj.exempt_income + adj.recoupments;
  const rawDeductions =
    expenses.cost_of_sales +
    expenses.salaries +
    (expenses.other_expenses - addbacks) +
    adj.finance_costs +
    adj.scrapping_allowance +
    expenses.capital_allowances;

  return { rawIncome, rawDeductions };
}

export function calculateQpd(data: EngineQpdInput): QpdResultJson {
  if (!Number.isFinite(data.exchange_rate) || !(data.exchange_rate > 0)) {
    throw new Error("exchange_rate must be a finite number greater than zero");
  }
  if (!Number.isFinite(data.tax_rate) || data.tax_rate < 0 || data.tax_rate > 1) {
    throw new Error("tax_rate must be between 0 and 1 (0% to 100%)");
  }
  if (!Number.isFinite(data.aids_levy_rate) || data.aids_levy_rate < 0 || data.aids_levy_rate > 1) {
    throw new Error("aids_levy_rate must be between 0 and 1 (0% to 100%)");
  }
  if (!Number.isFinite(data.usd_sales) || !Number.isFinite(data.zig_sales)) {
    throw new Error("sales figures must be valid finite numbers");
  }
  if (data.usd_sales < 0 || data.zig_sales < 0) {
    throw new Error("sales figures cannot be negative");
  }
  const expValues = [
    data.usd_expenses.cost_of_sales,
    data.usd_expenses.salaries,
    data.usd_expenses.other_expenses,
    data.usd_expenses.capital_allowances,
    data.zig_expenses.cost_of_sales,
    data.zig_expenses.salaries,
    data.zig_expenses.other_expenses,
    data.zig_expenses.capital_allowances,
  ];
  if (expValues.some((v) => !Number.isFinite(v))) {
    throw new Error("expense figures must be valid finite numbers");
  }
  if (expValues.some((v) => v < 0)) {
    throw new Error("expense figures cannot be negative");
  }

  const rules = getTaxRules(data.tax_year);
  if (!Number.isInteger(data.quarter) || !(data.quarter in rules.qpdCumulativePercentages)) throw new Error("quarter must be 1, 2, 3, or 4");
  const taxpayerCategory = data.taxpayer_category ?? "company_or_trust";
  const specialQpdCase = data.special_qpd_case ?? "standard";
  const registeredWithZimra = data.registered_with_zimra ?? true;
  const fixedQpdAmount = getNotice58FixedQpdAmount(data.tax_year, specialQpdCase, registeredWithZimra, data.notice58_trade_type);
  if (fixedQpdAmount !== null) {
    if ([data.sports_expenditure_credit_usd ?? 0, data.sports_expenditure_credit_zig ?? 0, data.sports_credit_brought_forward_usd ?? 0, data.sports_credit_brought_forward_zig ?? 0].some((value) => value > 0)) throw new Error("Section 13C credits cannot be claimed against a Public Notice 58 fixed-QPD amount.");
    if ((data.other_tax_credits_usd ?? 0) > 0 || (data.other_tax_credits_zig ?? 0) > 0) throw new Error("Tax credits cannot be applied against a Public Notice 58 fixed-QPD amount.");
    if (!Number.isFinite(data.previous_qpds_paid_usd) || data.previous_qpds_paid_usd < 0 || !Number.isFinite(data.previous_qpds_paid_zig) || data.previous_qpds_paid_zig < 0) throw new Error("previous_qpds_paid_usd/zig must be finite and non-negative");
    const schedule: QpdInstalmentOut[] = [1, 2, 3, 4].map((q) => { const rule = rules.qpdRules[q]; return { label: `Q${q} - ${rule.paymentDate}`, percentage: 0.25, usd: fixedQpdAmount, zig: 0, usd_paid: 0, zig_paid: 0, usd_balance: fixedQpdAmount, zig_balance: 0, income_tax_usd: 0, income_tax_zig: 0, aids_levy_usd: 0, aids_levy_zig: 0, return_date: rule.returnDate }; });
    const cumulativeDue = roundHalfUpCents(fixedQpdAmount * data.quarter);
    return { usd_ratio: 0, zig_ratio: 0, payment_ratio_usd: 1, payment_ratio_zig: 0, adjusted_income_usd: 0, adjusted_income_zig: 0, adjusted_deductions_usd: 0, adjusted_deductions_zig: 0, taxable_profit_usd: 0, taxable_profit_zig: 0, tax_payable_usd: 0, tax_payable_zig: 0, aids_levy_usd: 0, aids_levy_zig: 0, total_tax_usd: roundHalfUpCents(fixedQpdAmount * 4), total_tax_zig: 0, quarter_percentage: 0.25, original_income_usd: 0, original_income_zig: 0, original_deductions_usd: 0, original_deductions_zig: 0, fifty_fifty_excess_usd_transferred: 0, income_tax_before_credits_usd: 0, income_tax_before_credits_zig: 0, other_credits_applied_usd: 0, other_credits_applied_zig: 0, sports_credit_opening_usd: 0, sports_credit_opening_zig: 0, total_credits_applied_usd: 0, total_credits_applied_zig: 0, withholding_total_usd: 0, withholding_total_zig: 0, sports_credit_eligible_usd: 0, sports_credit_eligible_zig: 0, sports_credit_applied_usd: 0, sports_credit_applied_zig: 0, sports_credit_carried_forward_usd: 0, sports_credit_carried_forward_zig: 0, sports_credit_added_to_assessed_loss_usd: 0, sports_credit_added_to_assessed_loss_zig: 0, schedule, quarter: data.quarter, due_date: rules.qpdPaymentDates[data.quarter], cumulative_percentage: 0, cumulative_due_usd: cumulativeDue, cumulative_due_zig: 0, previous_paid_usd: roundHalfUpCents(data.previous_qpds_paid_usd), previous_paid_zig: roundHalfUpCents(data.previous_qpds_paid_zig), net_payable_usd: roundHalfUpCents(Math.max(0, cumulativeDue - data.previous_qpds_paid_usd)), net_payable_zig: 0, rule_mode: "notice58_fixed_quarterly", return_due_date: rules.qpdReturnDates[data.quarter], own_taxable_profit_usd: 0, own_taxable_profit_zig: 0, rule_version: rules.ruleVersion };
  }
  const resolvedTaxRate = resolveTaxpayerTaxRate(data.tax_year, taxpayerCategory, data.years_in_operation, data.manufacturing_export_percent, specialQpdCase, registeredWithZimra, data.notice58_trade_type);
  const sportsClaim = calculateSection13CExpenditure(data, data.exchange_rate);
  const sportsCreditUsd = sportsClaim.eligibleUsd, sportsCreditZig = sportsClaim.eligibleZig;
  const sportsCreditBroughtForwardUsd = sportsClaim.openingUsd, sportsCreditBroughtForwardZig = sportsClaim.openingZig;
  const otherCreditsUsd = data.other_tax_credits_usd ?? 0;
  const otherCreditsZig = data.other_tax_credits_zig ?? 0;
  const wht = resolveWithholdingBreakdown(data);
  const creditAndLossValues = [
    data.assessed_loss_usd,
    data.assessed_loss_zig,
    otherCreditsUsd,
    otherCreditsZig,
    wht.totalUsd,
    wht.totalZig,
    data.previous_qpds_paid_usd,
    data.previous_qpds_paid_zig,
  ];
  if (creditAndLossValues.some((v) => !Number.isFinite(v))) {
    throw new Error("Deduction/credit/prior-paid inputs must be valid finite numbers");
  }
  if (creditAndLossValues.some((v) => v < 0)) {
    throw new Error("Deduction/credit/prior-paid inputs cannot be negative");
  }
  if (
    otherCreditsUsd + otherCreditsZig > 0 &&
    !data.other_tax_credit_reference?.trim()
  ) {
    throw new Error("Enter the statutory or double-taxation relief reference for eligible tax credits claimed.");
  }
  if (
    wht.totalUsd + wht.totalZig > 0 &&
    !data.withholding_credit_reference?.trim()
  ) {
    throw new Error("Enter the withholding certificate or official statement reference for claimed credits.");
  }

  const usdAdj = data.usd_adjustments ?? emptyAdjustments();
  const zigAdj = data.zig_adjustments ?? emptyAdjustments();
  const { rawIncome: rawIncomeUsd, rawDeductions: rawDedUsd } = validateCurrencyAdjustments(
    "USD",
    data.usd_sales,
    data.usd_expenses,
    usdAdj
  );
  const { rawIncome: rawIncomeZig, rawDeductions: rawDedZig } = validateCurrencyAdjustments(
    "ZiG",
    data.zig_sales,
    data.zig_expenses,
    zigAdj
  );

  const exchangeRate = data.exchange_rate;
  const ownTaxableUsd = Math.max(0, rawIncomeUsd - rawDedUsd - data.assessed_loss_usd);
  const ownTaxableZig = Math.max(0, rawIncomeZig - rawDedZig - data.assessed_loss_zig);

  const zigIncomeInUsd = rawIncomeZig / exchangeRate;
  const totalIncomeUsd = rawIncomeUsd + zigIncomeInUsd;

  const usdRatio = totalIncomeUsd > 0 ? rawIncomeUsd / totalIncomeUsd : 0;
  const zigRatio = totalIncomeUsd > 0 ? zigIncomeInUsd / totalIncomeUsd : 0;

  let ruleMode: QpdRuleMode;
  let paymentRatioUsd: number;
  let paymentRatioZig: number;
  let adjustedIncomeUsd: number;
  let adjustedIncomeZig: number;
  let adjustedDeductionsUsd: number;
  let adjustedDeductionsZig: number;
  let taxableProfitUsd: number;
  let taxableProfitZig: number;

  if (totalIncomeUsd === 0) {
    ruleMode = "zero_income";
    paymentRatioUsd = 0;
    paymentRatioZig = 0;
    adjustedIncomeUsd = 0;
    adjustedIncomeZig = 0;
    adjustedDeductionsUsd = rawDedUsd;
    adjustedDeductionsZig = rawDedZig;
    taxableProfitUsd = 0;
    taxableProfitZig = 0;
  } else if (usdRatio > rules.foreignCurrencyThreshold) {
    // Paragraph 1A (> 50% USD): apply 50:50 basis AFTER applying assessed losses
    // to the pre-split taxable base.
    ruleMode = "50_50_basis";
    paymentRatioUsd = 0.5;
    paymentRatioZig = 0.5;

    const totalDedEq = rawDedUsd + rawDedZig / exchangeRate;
    const totalLossEq = data.assessed_loss_usd + data.assessed_loss_zig / exchangeRate;

    adjustedIncomeUsd = 0.5 * totalIncomeUsd;
    adjustedIncomeZig = 0.5 * totalIncomeUsd * exchangeRate;
    adjustedDeductionsUsd = 0.5 * totalDedEq;
    adjustedDeductionsZig = 0.5 * totalDedEq * exchangeRate;

    const preLossProfitEq = Math.max(0, totalIncomeUsd - totalDedEq);
    const netTaxableEq = Math.max(0, preLossProfitEq - totalLossEq);

    taxableProfitUsd = 0.5 * netTaxableEq;
    taxableProfitZig = 0.5 * netTaxableEq * exchangeRate;
  } else {
    // Paragraph 1B (<= 50% USD): account independently in the currency of trade.
    ruleMode = "currency_of_trade";
    paymentRatioUsd = usdRatio;
    paymentRatioZig = zigRatio;
    adjustedIncomeUsd = rawIncomeUsd;
    adjustedIncomeZig = rawIncomeZig;
    adjustedDeductionsUsd = rawDedUsd;
    adjustedDeductionsZig = rawDedZig;
    taxableProfitUsd = ownTaxableUsd;
    taxableProfitZig = ownTaxableZig;
  }

  const currentYearProfitUsdEq = rawIncomeUsd + rawIncomeZig / exchangeRate - rawDedUsd - rawDedZig / exchangeRate;
  const assessedLossYearUsd = ruleMode === "50_50_basis" ? currentYearProfitUsdEq < 0 : rawIncomeUsd - rawDedUsd < 0;
  const assessedLossYearZig = ruleMode === "50_50_basis" ? assessedLossYearUsd : rawIncomeZig - rawDedZig < 0;
  const incomeTaxBeforeCreditUsd = taxableProfitUsd * resolvedTaxRate;
  const incomeTaxBeforeCreditZig = taxableProfitZig * resolvedTaxRate;
  const otherCreditsAppliedUsd = Math.min(incomeTaxBeforeCreditUsd, otherCreditsUsd);
  const otherCreditsAppliedZig = Math.min(incomeTaxBeforeCreditZig, otherCreditsZig);
  const remainingTaxFor13cUsd = Math.max(0, incomeTaxBeforeCreditUsd - otherCreditsAppliedUsd);
  const remainingTaxFor13cZig = Math.max(0, incomeTaxBeforeCreditZig - otherCreditsAppliedZig);
  const sportsCreditAddedToLossUsd = assessedLossYearUsd ? sportsCreditUsd : 0;
  const sportsCreditAddedToLossZig = assessedLossYearZig ? sportsCreditZig : 0;
  const availableSportsCreditUsd = assessedLossYearUsd ? sportsCreditBroughtForwardUsd : sportsCreditBroughtForwardUsd + sportsCreditUsd;
  const availableSportsCreditZig = assessedLossYearZig ? sportsCreditBroughtForwardZig : sportsCreditBroughtForwardZig + sportsCreditZig;
  const sportsCreditAppliedUsd = Math.min(remainingTaxFor13cUsd, availableSportsCreditUsd);
  const sportsCreditAppliedZig = Math.min(remainingTaxFor13cZig, availableSportsCreditZig);
  const sportsCreditCarriedForwardUsd = availableSportsCreditUsd - sportsCreditAppliedUsd;
  const sportsCreditCarriedForwardZig = availableSportsCreditZig - sportsCreditAppliedZig;
  const taxPayableUsd = Math.max(0, remainingTaxFor13cUsd - sportsCreditAppliedUsd);
  const taxPayableZig = Math.max(0, remainingTaxFor13cZig - sportsCreditAppliedZig);
  const aidsLevyUsd = taxPayableUsd * rules.aidsLevyRate;
  const aidsLevyZig = taxPayableZig * rules.aidsLevyRate;
  const totalTaxUsd = taxPayableUsd + aidsLevyUsd;
  const totalTaxZig = taxPayableZig + aidsLevyZig;

  const schedule: QpdInstalmentOut[] = [1, 2, 3, 4].map((q) => {
    const rule = rules.qpdRules[q];
    const usd = roundHalfUpCents(totalTaxUsd * rule.installmentPercentage);
    const zig = roundHalfUpCents(totalTaxZig * rule.installmentPercentage);
    return {
      label: `Q${q} - ${rule.paymentDate}`,
      percentage: rule.installmentPercentage,
      usd,
      zig,
      usd_paid: 0,
      zig_paid: 0,
      usd_balance: usd,
      zig_balance: zig,
      income_tax_usd: roundHalfUpCents(taxPayableUsd * rule.installmentPercentage),
      income_tax_zig: roundHalfUpCents(taxPayableZig * rule.installmentPercentage),
      aids_levy_usd: roundHalfUpCents(aidsLevyUsd * rule.installmentPercentage),
      aids_levy_zig: roundHalfUpCents(aidsLevyZig * rule.installmentPercentage),
      return_date: rule.returnDate,
    };
  });

  const cumulativePct = rules.qpdCumulativePercentages[data.quarter];
  const quarterPct = rules.qpdRules[data.quarter].installmentPercentage;
  const cumulativeDueUsd = totalTaxUsd * cumulativePct;
  const cumulativeDueZig = totalTaxZig * cumulativePct;
  const netPayableUsd = Math.max(0, cumulativeDueUsd - data.previous_qpds_paid_usd - wht.totalUsd);
  const netPayableZig = Math.max(0, cumulativeDueZig - data.previous_qpds_paid_zig - wht.totalZig);
  const excessUsdTransferred =
    ruleMode === "50_50_basis" ? Math.max(0, rawIncomeUsd - adjustedIncomeUsd) : 0;

  return {
    usd_ratio: usdRatio,
    zig_ratio: zigRatio,
    payment_ratio_usd: paymentRatioUsd,
    payment_ratio_zig: paymentRatioZig,
    adjusted_income_usd: adjustedIncomeUsd,
    adjusted_income_zig: adjustedIncomeZig,
    adjusted_deductions_usd: adjustedDeductionsUsd,
    adjusted_deductions_zig: adjustedDeductionsZig,
    taxable_profit_usd: taxableProfitUsd,
    taxable_profit_zig: taxableProfitZig,
    tax_payable_usd: taxPayableUsd,
    tax_payable_zig: taxPayableZig,
    aids_levy_usd: aidsLevyUsd,
    aids_levy_zig: aidsLevyZig,
    total_tax_usd: totalTaxUsd,
    total_tax_zig: totalTaxZig,
    quarter_percentage: quarterPct,
    original_income_usd: roundHalfUpCents(rawIncomeUsd),
    original_income_zig: roundHalfUpCents(rawIncomeZig),
    original_deductions_usd: roundHalfUpCents(rawDedUsd),
    original_deductions_zig: roundHalfUpCents(rawDedZig),
    fifty_fifty_excess_usd_transferred: roundHalfUpCents(excessUsdTransferred),
    income_tax_before_credits_usd: roundHalfUpCents(incomeTaxBeforeCreditUsd),
    income_tax_before_credits_zig: roundHalfUpCents(incomeTaxBeforeCreditZig),
    other_credits_applied_usd: roundHalfUpCents(otherCreditsAppliedUsd),
    other_credits_applied_zig: roundHalfUpCents(otherCreditsAppliedZig),
    sports_credit_opening_usd: roundHalfUpCents(sportsCreditBroughtForwardUsd),
    sports_credit_opening_zig: roundHalfUpCents(sportsCreditBroughtForwardZig),
    total_credits_applied_usd: roundHalfUpCents(otherCreditsAppliedUsd + sportsCreditAppliedUsd),
    total_credits_applied_zig: roundHalfUpCents(otherCreditsAppliedZig + sportsCreditAppliedZig),
    withholding_total_usd: wht.totalUsd,
    withholding_total_zig: wht.totalZig,
    sports_credit_eligible_usd: roundHalfUpCents(sportsCreditUsd),
    sports_credit_eligible_zig: roundHalfUpCents(sportsCreditZig),
    sports_credit_applied_usd: roundHalfUpCents(sportsCreditAppliedUsd),
    sports_credit_applied_zig: roundHalfUpCents(sportsCreditAppliedZig),
    sports_credit_carried_forward_usd: roundHalfUpCents(sportsCreditCarriedForwardUsd),
    sports_credit_carried_forward_zig: roundHalfUpCents(sportsCreditCarriedForwardZig),
    sports_credit_added_to_assessed_loss_usd: roundHalfUpCents(sportsCreditAddedToLossUsd),
    sports_credit_added_to_assessed_loss_zig: roundHalfUpCents(sportsCreditAddedToLossZig),
    schedule,
    quarter: data.quarter,
    due_date: rules.qpdPaymentDates[data.quarter],
    cumulative_percentage: cumulativePct,
    cumulative_due_usd: roundHalfUpCents(cumulativeDueUsd),
    cumulative_due_zig: roundHalfUpCents(cumulativeDueZig),
    previous_paid_usd: roundHalfUpCents(data.previous_qpds_paid_usd),
    previous_paid_zig: roundHalfUpCents(data.previous_qpds_paid_zig),
    net_payable_usd: roundHalfUpCents(netPayableUsd),
    net_payable_zig: roundHalfUpCents(netPayableZig),
    rule_mode: ruleMode,
    return_due_date: rules.qpdReturnDates[data.quarter],
    own_taxable_profit_usd: ownTaxableUsd,
    own_taxable_profit_zig: ownTaxableZig,
    rule_version: rules.ruleVersion,
  };
}

const SIA_RATE = 0.25;
const SIA_YEARS = 4;

export function computeCapitalAllowance(
  asset: { category: AssetCategory; cost: number; year_acquired: number; elect_sia: boolean },
  taxYear: number
): number {
  if (
    !Number.isFinite(asset.cost) ||
    !Number.isFinite(asset.year_acquired) ||
    !Number.isFinite(taxYear)
  ) {
    return 0;
  }
  const yearsSince = taxYear - asset.year_acquired;
  if (yearsSince < 0 || asset.cost <= 0) return 0;

  if (asset.elect_sia) {
    return yearsSince < SIA_YEARS ? roundHalfUpCents(asset.cost * SIA_RATE) : 0;
  }

  // Fourth Schedule paragraph 7 does not prescribe one universal
  // percentage for non-SIA machinery: the Commissioner determines a
  // reasonable annual amount. Do not invent a flat rate in the app.
  return 0;
}

/**
 * This helper is intentionally a reconciliation indicator only.
 * Section 72(10) deems an unpaid QPD deficit to remain unpaid from its due
 * date. Section 72(11) permits the Commissioner-General to waive all or
 * part of interest in specified circumstances; it does not create an
 * automatic 90%/95% annual test or a fixed penalty calculation.
 */
export function assessAccuracy(
  referenceTax: number,
  totalRemitted: number,
  isFinal = false
): ComplianceCheck {
  const hasTax = Number.isFinite(referenceTax) && referenceTax > 0;
  const remitted = Number.isFinite(totalRemitted) ? roundHalfUpCents(totalRemitted) : 0;
  const reference = hasTax ? roundHalfUpCents(referenceTax) : 0;
  return {
    status: hasTax ? "review_required" : "no_tax_due",
    is_final: isFinal,
    reference_tax: reference,
    total_remitted: remitted,
    accuracy_ratio: null,
    shortfall_to_90pct: null,
    shortfall_to_95pct: null,
    max_penalty_exposure: null,
    message: hasTax
      ? "Payment comparison only — not a statutory compliance or penalty assessment. Section 72(10) treats a QPD deficit as unpaid provisional tax from its due date. Section 72(11) concerns the Commissioner-General's discretion to waive all or part of interest in specified circumstances."
      : "No tax estimate is available for comparison.",
  };
}

export function assessAccuracyDual(
  referenceTaxUsd: number,
  referenceTaxZig: number,
  totalRemittedUsd: number,
  totalRemittedZig: number,
  isFinal = false
): { usd: ComplianceCheck; zig: ComplianceCheck; overall_status: ComplianceStatus } {
  const usd = assessAccuracy(referenceTaxUsd, totalRemittedUsd, isFinal);
  const zig = assessAccuracy(referenceTaxZig, totalRemittedZig, isFinal);
  const overall_status: ComplianceStatus =
    usd.status === "review_required" || zig.status === "review_required"
      ? "review_required"
      : "no_tax_due";
  return { usd, zig, overall_status };
}
