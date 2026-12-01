import {
  AssetCategory,
  ComplianceCheck,
  ComplianceStatus,
  CurrencyExpensesIn,
  QpdInstalmentOut,
  QpdResultJson,
} from "@/lib/types";

export interface QpdRule {
  quarter: number;
  installmentPercentage: number;
  paymentDate: string;
  returnDate: string | null;
}

export interface TaxRuleSet {
  taxYear: number;
  corporateTaxRate: number;
  aidsLevyRate: number;
  qpdRules: Record<number, QpdRule>;
  qpdCumulativePercentages: Record<number, number>;
  qpdPaymentDates: Record<number, string>;
}

function makeRuleSet(taxYear: number, q2ReturnDate: string | null): TaxRuleSet {
  const qpdRules: Record<number, QpdRule> = {
    1: { quarter: 1, installmentPercentage: 0.1, paymentDate: "25 March", returnDate: null },
    2: { quarter: 2, installmentPercentage: 0.25, paymentDate: "25 June", returnDate: q2ReturnDate },
    3: { quarter: 3, installmentPercentage: 0.3, paymentDate: "25 September", returnDate: null },
    4: { quarter: 4, installmentPercentage: 0.35, paymentDate: "20 December", returnDate: null },
  };
  return {
    taxYear,
    corporateTaxRate: 0.25,
    aidsLevyRate: 0.03,
    qpdRules,
    qpdCumulativePercentages: { 1: 0.1, 2: 0.35, 3: 0.65, 4: 1.0 },
    qpdPaymentDates: {
      1: "25 March",
      2: "25 June",
      3: "25 September",
      4: "20 December",
    },
  };
}

const TAX_RULE_REGISTRY: Record<number, TaxRuleSet> = {
  2025: makeRuleSet(2025, null),
  2026: makeRuleSet(2026, "20 June"),
};

export function getTaxRules(taxYear: number): TaxRuleSet {
  if (TAX_RULE_REGISTRY[taxYear]) return TAX_RULE_REGISTRY[taxYear];
  if (Number.isInteger(taxYear) && taxYear >= 2000 && taxYear <= 2100) {
    return makeRuleSet(taxYear, null);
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

export function calculateQpd(data: EngineQpdInput): QpdResultJson {
  if (!(data.exchange_rate > 0)) {
    throw new Error("exchange_rate must be greater than zero");
  }
  if (data.usd_sales < 0 || data.zig_sales < 0) {
    throw new Error("sales figures cannot be negative");
  }
  const rules = getTaxRules(data.tax_year);
  if (!(data.quarter in rules.qpdCumulativePercentages)) {
    throw new Error("quarter must be 1, 2, 3, or 4");
  }
  if (
    data.assessed_loss_usd < 0 ||
    data.assessed_loss_zig < 0 ||
    data.withholding_credits_usd < 0 ||
    data.withholding_credits_zig < 0 ||
    data.previous_qpds_paid_usd < 0 ||
    data.previous_qpds_paid_zig < 0
  ) {
    throw new Error("Deduction/credit/prior-paid inputs cannot be negative");
  }

  const exchangeRate = data.exchange_rate;
  const zigSalesInUsd = data.zig_sales / exchangeRate;
  const totalIncomeUsd = data.usd_sales + zigSalesInUsd;

  const usdRatio = totalIncomeUsd > 0 ? data.usd_sales / totalIncomeUsd : 0;
  const zigRatio = totalIncomeUsd > 0 ? zigSalesInUsd / totalIncomeUsd : 0;

  let paymentRatioUsd: number;
  let paymentRatioZig: number;
  if (totalIncomeUsd === 0) {
    paymentRatioUsd = 0.5;
    paymentRatioZig = 0.5;
  } else if (usdRatio > zigRatio) {
    paymentRatioUsd = 0.5;
    paymentRatioZig = 0.5;
  } else {
    paymentRatioUsd = usdRatio;
    paymentRatioZig = zigRatio;
  }

  const usdEquiv = (u: number, z: number) => u + z / exchangeRate;
  const cosEq = usdEquiv(data.usd_expenses.cost_of_sales, data.zig_expenses.cost_of_sales);
  const salEq = usdEquiv(data.usd_expenses.salaries, data.zig_expenses.salaries);
  const othEq = usdEquiv(data.usd_expenses.other_expenses, data.zig_expenses.other_expenses);
  const capEq = usdEquiv(data.usd_expenses.capital_allowances, data.zig_expenses.capital_allowances);

  const adjustedIncomeUsd = paymentRatioUsd * totalIncomeUsd;
  const adjustedIncomeZig = paymentRatioZig * totalIncomeUsd * exchangeRate;

  const splitUsd = (line: number) => paymentRatioUsd * line;
  const splitZig = (line: number) => paymentRatioZig * line * exchangeRate;

  const adjustedDeductionsUsd = splitUsd(cosEq) + splitUsd(salEq) + splitUsd(othEq) + splitUsd(capEq);
  const adjustedDeductionsZig = splitZig(cosEq) + splitZig(salEq) + splitZig(othEq) + splitZig(capEq);

  let taxableProfitUsd = Math.max(0, adjustedIncomeUsd - adjustedDeductionsUsd);
  let taxableProfitZig = Math.max(0, adjustedIncomeZig - adjustedDeductionsZig);

  taxableProfitUsd = Math.max(0, taxableProfitUsd - data.assessed_loss_usd);
  taxableProfitZig = Math.max(0, taxableProfitZig - data.assessed_loss_zig);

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
