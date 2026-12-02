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
  returnDate: string;
}

export interface TaxRuleSet {
  taxYear: number;
  corporateTaxRate: number;
  aidsLevyRate: number;
  foreignCurrencyThreshold: number;
  qpdRules: Record<number, QpdRule>;
  qpdCumulativePercentages: Record<number, number>;
  qpdPaymentDates: Record<number, string>;
  qpdReturnDates: Record<number, string>;
}

function makeRuleSet(taxYear: number): TaxRuleSet {
  const qpdRules: Record<number, QpdRule> = {
    1: { quarter: 1, installmentPercentage: 0.1, paymentDate: "25 March", returnDate: "20 March" },
    2: { quarter: 2, installmentPercentage: 0.25, paymentDate: "25 June", returnDate: "20 June" },
    3: { quarter: 3, installmentPercentage: 0.3, paymentDate: "25 September", returnDate: "20 September" },
    4: { quarter: 4, installmentPercentage: 0.35, paymentDate: "20 December", returnDate: "15 December" },
  };
  return {
    taxYear,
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
      1: "20 March",
      2: "20 June",
      3: "20 September",
      4: "15 December",
    },
  };
}

const TAX_RULE_REGISTRY: Record<number, TaxRuleSet> = {
  2025: makeRuleSet(2025),
  2026: makeRuleSet(2026),
};

export function getTaxRules(taxYear: number): TaxRuleSet {
  if (TAX_RULE_REGISTRY[taxYear]) return TAX_RULE_REGISTRY[taxYear];
  if (Number.isInteger(taxYear) && taxYear >= 2000 && taxYear <= 2100) {
    return makeRuleSet(taxYear);
  }
  throw new Error(`No tax rule set is configured for tax year ${taxYear}.`);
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
  withholding_credits_usd: number;
  withholding_credits_zig: number;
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
  if (!Number.isInteger(data.quarter) || !(data.quarter in rules.qpdCumulativePercentages)) {
    throw new Error("quarter must be 1, 2, 3, or 4");
  }
  const creditAndLossValues = [
    data.assessed_loss_usd,
    data.assessed_loss_zig,
    data.withholding_credits_usd,
    data.withholding_credits_zig,
    data.previous_qpds_paid_usd,
    data.previous_qpds_paid_zig,
  ];
  if (creditAndLossValues.some((v) => !Number.isFinite(v))) {
    throw new Error("Deduction/credit/prior-paid inputs must be valid finite numbers");
  }
  if (creditAndLossValues.some((v) => v < 0)) {
    throw new Error("Deduction/credit/prior-paid inputs cannot be negative");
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

  const taxPayableUsd = taxableProfitUsd * data.tax_rate;
  const taxPayableZig = taxableProfitZig * data.tax_rate;
  const aidsLevyUsd = taxPayableUsd * data.aids_levy_rate;
  const aidsLevyZig = taxPayableZig * data.aids_levy_rate;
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
  const cumulativeDueUsd = totalTaxUsd * cumulativePct;
  const cumulativeDueZig = totalTaxZig * cumulativePct;
  const netPayableUsd = Math.max(0, cumulativeDueUsd - data.previous_qpds_paid_usd - data.withholding_credits_usd);
  const netPayableZig = Math.max(0, cumulativeDueZig - data.previous_qpds_paid_zig - data.withholding_credits_zig);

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
  };
}

const WEAR_AND_TEAR_RATES: Record<AssetCategory, number> = {
  commercial_building: 0.025,
  industrial_farm_building: 0.05,
  motor_vehicle: 0.2,
  machinery_other: 0.1,
};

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

  const rate = WEAR_AND_TEAR_RATES[asset.category] ?? 0.1;
  const alreadyClaimed = asset.cost * rate * yearsSince;
  if (alreadyClaimed >= asset.cost) return 0;
  const remaining = asset.cost - alreadyClaimed;
  const thisYear = asset.cost * rate;
  return roundHalfUpCents(thisYear <= remaining ? thisYear : remaining);
}

const ACCURACY_THRESHOLD = 0.9;
const BUFFER_TARGET = 0.95;

export function assessAccuracy(
  referenceTax: number,
  totalRemitted: number,
  isFinal = false
): ComplianceCheck {
  if (referenceTax <= 0) {
    return {
      status: "no_tax_due",
      is_final: isFinal,
      reference_tax: roundHalfUpCents(referenceTax),
      total_remitted: roundHalfUpCents(totalRemitted),
      accuracy_ratio: null,
      shortfall_to_90pct: 0,
      shortfall_to_95pct: 0,
      max_penalty_exposure: 0,
      message: "No tax liability to test against.",
    };
  }

  const ratio = totalRemitted / referenceTax;
  const floor90 = referenceTax * ACCURACY_THRESHOLD;
  const target95 = referenceTax * BUFFER_TARGET;
  const shortfall90 = Math.max(0, floor90 - totalRemitted);
  const shortfall95 = Math.max(0, target95 - totalRemitted);
  const maxExposure = shortfall90;
  const pctDisplay = (ratio * 100).toFixed(1);

  let status: ComplianceStatus;
  let message: string;
  if (shortfall90 > 0) {
    status = "under_estimated";
    const verb = isFinal ? "is" : "would currently be";
    message =
      `Remitted ${pctDisplay}% of ${isFinal ? "the final assessed" : "the current estimated"} ` +
      `liability - below the 90% statutory floor. Under Section 72(11), this ${verb} exposed to a penalty ` +
      `of up to ${roundHalfUpCents(maxExposure).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (100% of the shortfall) plus statutory interest.`;
  } else if (shortfall95 > 0) {
    status = "within_buffer";
    message =
      `Remitted ${pctDisplay}% - clears the 90% statutory floor, but hasn't reached ZIMRA's own ` +
      `recommended 95% safety margin against a year-end audit adjustment.`;
  } else {
    status = "fully_compliant";
    message = `Remitted ${pctDisplay}% - clear of both the 90% statutory floor and the 95% buffer target.`;
  }

  return {
    status,
    is_final: isFinal,
    reference_tax: roundHalfUpCents(referenceTax),
    total_remitted: roundHalfUpCents(totalRemitted),
    accuracy_ratio: ratio,
    shortfall_to_90pct: roundHalfUpCents(shortfall90),
    shortfall_to_95pct: roundHalfUpCents(shortfall95),
    max_penalty_exposure: roundHalfUpCents(maxExposure),
    message,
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
  const order: ComplianceStatus[] = ["under_estimated", "within_buffer", "fully_compliant", "no_tax_due"];
  const overall_status = [usd.status, zig.status].sort((a, b) => order.indexOf(a) - order.indexOf(b))[0];
  return { usd, zig, overall_status };
}
