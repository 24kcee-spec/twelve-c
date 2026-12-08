import { QpdCalculationOut } from "./types";

/**
 * Calendar due dates for each QPD, by 1-indexed quarter number - matches
 * zimra_qpd.calculator.QUARTER_DUE_DATES (25 March / 25 June /
 * 25 September / 20 December).
 */
export const QUARTER_DATES: {
  month: number;
  day: number;
  short: string;
  returnMonth: number;
  returnDay: number;
  returnShort: string;
}[] = [
  { month: 2, day: 25, short: "25 Mar", returnMonth: 2, returnDay: 20, returnShort: "20 Mar" },
  { month: 5, day: 25, short: "25 Jun", returnMonth: 5, returnDay: 20, returnShort: "20 Jun" },
  { month: 8, day: 25, short: "25 Sep", returnMonth: 8, returnDay: 20, returnShort: "20 Sep" },
  { month: 11, day: 20, short: "20 Dec", returnMonth: 11, returnDay: 15, returnShort: "15 Dec" },
];

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function quarterDueDate(taxYear: number, quarter: number): Date {
  const meta = QUARTER_DATES[quarter - 1] ?? QUARTER_DATES[0];
  return new Date(taxYear, meta.month, meta.day);
}

export function quarterReturnDate(taxYear: number, quarter: number): Date {
  const meta = QUARTER_DATES[quarter - 1] ?? QUARTER_DATES[0];
  return new Date(taxYear, meta.returnMonth, meta.returnDay);
}

export function latestTaxYear(calculations: Pick<QpdCalculationOut, "tax_year">[]): number | null {
  if (calculations.length === 0) return null;
  let maxYear = calculations[0].tax_year;
  for (let i = 1; i < calculations.length; i += 1) {
    if (calculations[i].tax_year > maxYear) maxYear = calculations[i].tax_year;
  }
  return maxYear;
}

export function groupCalculationsByYear(
  calculations: QpdCalculationOut[]
): { year: number; items: QpdCalculationOut[] }[] {
  const byYear = new Map<number, QpdCalculationOut[]>();
  for (const calc of calculations) {
    const bucket = byYear.get(calc.tax_year);
    if (bucket) {
      bucket.push(calc);
    } else {
      byYear.set(calc.tax_year, [calc]);
    }
  }
  return Array.from(byYear.entries())
    .sort(([a], [b]) => b - a)
    .map(([year, items]) => ({
      year,
      items: [...items].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)),
    }));
}

export interface QuarterObligation {
  quarter: number;
  label: string;
  taxYear: number;
  returnDate: Date;
  dueDate: Date;
  returnShort: string;
  paymentShort: string;
  isNotice58: boolean;
  usdOwed: number;
  zigOwed: number;
  usdPaid: number;
  zigPaid: number;
  usdBalance: number;
  zigBalance: number;
  confirmed: boolean;
  partial: boolean;
  paid: boolean;
  calculationId: string;
}

/**
 * Returns what the user actually confirmed/recorded as paid for a calculation.
 * Unconfirmed calculations (`payment_confirmed_at === null`) ALWAYS resolve
 * to 0 paid - even if a legacy backend record seeded `actual_*_paid`.
 */
export function getConfirmedPaidAmounts(
  calc: Pick<QpdCalculationOut, "actual_usd_paid" | "actual_zig_paid" | "payment_confirmed_at">
): { usd: number; zig: number; confirmed: boolean } {
  if (!calc.payment_confirmed_at) {
    return { usd: 0, zig: 0, confirmed: false };
  }
  return {
    usd: calc.actual_usd_paid ?? 0,
    zig: calc.actual_zig_paid ?? 0,
    confirmed: true,
  };
}

/**
 * Builds one obligation per quarter that genuinely has its own calculation
 * record for this business/tax year, using that record's net_payable_{usd,zig}
 * and confirmed actual_{usd,zig}_paid (defaulting to 0 when unconfirmed).
 *
 * If a quarter was recalculated more than once, the most recent run wins -
 * same "latest run wins" rule the backend uses.
 */
export function evaluatedQuarterObligations(
  calculations: QpdCalculationOut[],
  taxYear: number
): QuarterObligation[] {
  const latestByQuarter = new Map<number, QpdCalculationOut>();
  for (const calc of calculations) {
    if (calc.tax_year !== taxYear || (calc.status ?? "active") !== "active") continue;
    const existing = latestByQuarter.get(calc.quarter);
    if (!existing || new Date(calc.created_at) > new Date(existing.created_at)) {
      latestByQuarter.set(calc.quarter, calc);
    }
  }

  return Array.from(latestByQuarter.values())
    .map((calc): QuarterObligation => {
      const meta = QUARTER_DATES[calc.quarter - 1] ?? QUARTER_DATES[0];
      const usdOwed = calc.result_json.net_payable_usd ?? 0;
      const zigOwed = calc.result_json.net_payable_zig ?? 0;
      const { usd: usdPaid, zig: zigPaid, confirmed } = getConfirmedPaidAmounts(calc);
      const usdBalance = Math.max(0, usdOwed - usdPaid);
      const zigBalance = Math.max(0, zigOwed - zigPaid);
      const noTaxDue = usdOwed <= 0.01 && zigOwed <= 0.01;
      const paid = noTaxDue || (confirmed && usdBalance <= 0.01 && zigBalance <= 0.01);
      const partial = !paid && confirmed && (usdPaid > 0.005 || zigPaid > 0.005);
      return {
        quarter: calc.quarter,
        label: calc.quarter_label || `Q${calc.quarter}`,
        taxYear: calc.tax_year,
        returnDate: quarterReturnDate(calc.tax_year, calc.quarter),
        dueDate: quarterDueDate(calc.tax_year, calc.quarter),
        returnShort: meta.returnShort,
        paymentShort: meta.short,
        isNotice58: calc.result_json.rule_mode === "notice58_fixed_quarterly",
        usdOwed,
        zigOwed,
        usdPaid,
        zigPaid,
        usdBalance,
        zigBalance,
        confirmed,
        partial,
        paid,
        calculationId: calc.id,
      };
    })
    .sort((a, b) => a.quarter - b.quarter);
}

/** Splits evaluated obligations into overdue (past due, unpaid) and
 *  upcoming (not yet due, unpaid), nearest-due first. Quarters with no
 *  calculation record never appear in `obligations` at all, so they can
 *  never land in either bucket. */
export function splitObligations(
  obligations: QuarterObligation[],
  today: Date = startOfDay(new Date())
): { overdue: QuarterObligation[]; upcoming: QuarterObligation[] } {
  const overdue = obligations.filter((o) => !o.paid && o.dueDate < today);
  const upcoming = obligations
    .filter((o) => !o.paid && o.dueDate >= today)
    .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
  return { overdue, upcoming };
}

export function parsePaymentAmountDraft(
  raw: string
): { valid: true; amount: number } | { valid: false } {
  const trimmed = raw.trim();
  if (trimmed === "") return { valid: true, amount: 0 };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return { valid: false };
  return { valid: true, amount: parsed };
}

export type QuarterReconciliationStatus = "missing" | "nil_settled" | "unpaid" | "partial" | "paid";

export function getQuarterReconciliationStatus(input: {
  hasCalculation: boolean;
  netDueUsd: number | null | undefined;
  netDueZig: number | null | undefined;
  actualUsdPaid: number | null | undefined;
  actualZigPaid: number | null | undefined;
  paymentConfirmedAt: string | null | undefined;
}): {
  status: QuarterReconciliationStatus;
  noTaxDue: boolean;
  confirmed: boolean;
  remainingUsd: number;
  remainingZig: number;
} {
  if (!input.hasCalculation) {
    return {
      status: "missing",
      noTaxDue: false,
      confirmed: false,
      remainingUsd: 0,
      remainingZig: 0,
    };
  }
  const dueUsd = Math.max(0, input.netDueUsd ?? 0);
  const dueZig = Math.max(0, input.netDueZig ?? 0);
  const noTaxDue = dueUsd <= 0.01 && dueZig <= 0.01;
  const confirmed = Boolean(input.paymentConfirmedAt);
  const paidUsd = confirmed ? Math.max(0, input.actualUsdPaid ?? 0) : 0;
  const paidZig = confirmed ? Math.max(0, input.actualZigPaid ?? 0) : 0;
  const remainingUsd = Math.max(0, dueUsd - paidUsd);
  const remainingZig = Math.max(0, dueZig - paidZig);

  if (noTaxDue) {
    return { status: "nil_settled", noTaxDue: true, confirmed, remainingUsd: 0, remainingZig: 0 };
  }
  if (!confirmed) {
    return { status: "unpaid", noTaxDue: false, confirmed: false, remainingUsd: dueUsd, remainingZig: dueZig };
  }
  if (remainingUsd <= 0.01 && remainingZig <= 0.01) {
    return { status: "paid", noTaxDue: false, confirmed: true, remainingUsd, remainingZig };
  }
  return { status: "partial", noTaxDue: false, confirmed: true, remainingUsd, remainingZig };
}

