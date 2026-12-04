import { money, percent } from "./format";
import { QpdResultJson, QpdRuleMode, QpdStoredInput } from "./types";

const RETURN_DUE_FULL = ["20 March", "20 June", "20 September", "15 December"];
const PAYMENT_DUE_FULL = ["25 March", "25 June", "25 September", "20 December"];

export interface TarmsBoxRow {
  id: string;
  boxCode: string;
  label: string;
  hint?: string;
  usd: number;
  zig: number;
  usdCopyValue: string;
  zigCopyValue: string;
  emphasis?: boolean;
  /** True when the row represents a Notice 58 USD-only obligation with no ZiG box. */
  usdOnly?: boolean;
}

export interface TarmsFilingSheet {
  quarter: number;
  quarterLabel: string;
  taxYear?: number;
  ruleMode: QpdRuleMode;
  assessmentBasisLabel: string;
  returnDueDate: string;
  paymentDueDate: string;
  exchangeRate: number | null;
  taxRatePct: number | null;
  aidsLevyPct: number | null;
  isNotice58: boolean;
  rows: TarmsBoxRow[];
  checklist: string[];
}

function fmtPlain(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return (Math.abs(safe) < 0.005 ? 0 : safe).toFixed(2);
}

function makeRow(params: {
  id: string;
  boxCode: string;
  label: string;
  hint?: string;
  usd: number;
  zig: number;
  emphasis?: boolean;
  usdOnly?: boolean;
}): TarmsBoxRow {
  return {
    ...params,
    usdCopyValue: fmtPlain(params.usd),
    zigCopyValue: fmtPlain(params.zig),
  };
}

export function resolveRuleMode(result: QpdResultJson): QpdRuleMode {
  return (
    result.rule_mode ??
    (result.usd_ratio === 0 && result.zig_ratio === 0
      ? "zero_income"
      : result.usd_ratio > 0.5
        ? "50_50_basis"
        : "currency_of_trade")
  );
}

export function buildTarmsFilingSheet(
  result: QpdResultJson,
  input?: QpdStoredInput,
  taxYear?: number
): TarmsFilingSheet {
  const idx = Math.max(0, Math.min(3, result.quarter - 1));
  const ruleMode = resolveRuleMode(result);
  const isNotice58 = ruleMode === "notice58_fixed_quarterly";

  const returnDueRaw = result.return_due_date ?? RETURN_DUE_FULL[idx] ?? "20 March";
  const paymentDueRaw = result.due_date ?? PAYMENT_DUE_FULL[idx] ?? "25 March";
  const returnDueDate = taxYear && !/\b\d{4}\b/.test(returnDueRaw) ? `${returnDueRaw} ${taxYear}` : returnDueRaw;
  const paymentDueDate = taxYear && !/\b\d{4}\b/.test(paymentDueRaw) ? `${paymentDueRaw} ${taxYear}` : paymentDueRaw;

  const assessmentBasisLabel = isNotice58
    ? "Public Notice 58 of 2026 — Fixed unregistered-trader QPD"
    : ruleMode === "50_50_basis"
      ? "Par. 1A (50:50 basis) — USD sales exceed 50%"
      : ruleMode === "currency_of_trade"
        ? "Par. 1B (Currency of Trade) — USD sales 50% or less"
        : "Zero income — Currency of Trade";

  const sportsAppliedUsd = result.sports_credit_applied_usd ?? 0;
  const sportsAppliedZig = result.sports_credit_applied_zig ?? 0;
  const sportsCarriedForwardUsd = result.sports_credit_carried_forward_usd ?? 0;
  const sportsCarriedForwardZig = result.sports_credit_carried_forward_zig ?? 0;
  const sportsAddedToLossUsd = result.sports_credit_added_to_assessed_loss_usd ?? 0;
  const sportsAddedToLossZig = result.sports_credit_added_to_assessed_loss_zig ?? 0;
  const grossItUsd = Math.round((result.tax_payable_usd + sportsAppliedUsd) * 100) / 100;
  const grossItZig = Math.round((result.tax_payable_zig + sportsAppliedZig) * 100) / 100;

  const taxRatePct =
    result.taxable_profit_usd > 0
      ? (grossItUsd / result.taxable_profit_usd) * 100
      : result.taxable_profit_zig > 0
        ? (grossItZig / result.taxable_profit_zig) * 100
        : input?.tax_rate !== undefined
          ? input.tax_rate * 100
          : null;

  const aidsLevyPct =
    result.tax_payable_usd > 0
      ? (result.aids_levy_usd / result.tax_payable_usd) * 100
      : result.tax_payable_zig > 0
        ? (result.aids_levy_zig / result.tax_payable_zig) * 100
        : input?.aids_levy_rate !== undefined
          ? input.aids_levy_rate * 100
          : null;

  const rows: TarmsBoxRow[] = [];

  if (isNotice58) {
    const fixedPerQuarter = result.schedule[0]?.usd ?? result.net_payable_usd;
    rows.push(
      makeRow({
        id: "fixed-quarter",
        boxCode: "N58-1",
        label: "Fixed quarterly provisional tax",
        hint: "Public Notice 58 fixed USD charge for unregistered trade category",
        usd: fixedPerQuarter,
        zig: 0,
        usdOnly: true,
      }),
      makeRow({
        id: "annual-fixed",
        boxCode: "N58-2",
        label: "Annual fixed obligation (4 QPDs)",
        usd: result.total_tax_usd,
        zig: 0,
        usdOnly: true,
      }),
      makeRow({
        id: "cum-due",
        boxCode: "N58-3",
        label: `Cumulative obligation through QPD${result.quarter}`,
        usd: result.cumulative_due_usd,
        zig: 0,
        usdOnly: true,
      }),
      makeRow({
        id: "prior-paid",
        boxCode: "N58-4",
        label: "Less confirmed prior QPDs remitted",
        usd: result.previous_paid_usd,
        zig: 0,
        usdOnly: true,
      }),
      makeRow({
        id: "net-payable",
        boxCode: "PAY",
        label: `Net QPD${result.quarter} payable on TaRMS`,
        usd: result.net_payable_usd,
        zig: 0,
        emphasis: true,
        usdOnly: true,
      })
    );

    return {
      quarter: result.quarter,
      quarterLabel: `QPD${result.quarter}`,
      taxYear,
      ruleMode,
      assessmentBasisLabel,
      returnDueDate,
      paymentDueDate,
      exchangeRate: null,
      taxRatePct: null,
      aidsLevyPct: null,
      isNotice58: true,
      rows,
      checklist: [
        `File QPD${result.quarter} declaration on TaRMS by ${returnDueDate} and settle ${money(result.net_payable_usd, "USD")} by ${paymentDueDate}.`,
        "Confirm ZIMRA registration status before each due date: applying for or obtaining ZIMRA registration before the due date moves the business onto standard self-assessment QPD rules.",
      ],
    };
  }

  if (input) {
    rows.push(
      makeRow({
        id: "gross-sales",
        boxCode: "REV",
        label: "Annualized gross sales entered",
        hint: `Entered currency split: ${percent(result.usd_ratio)} USD / ${percent(result.zig_ratio)} ZiG`,
        usd: input.usd_sales,
        zig: input.zig_sales,
      })
    );
  }

  rows.push(
    makeRow({
      id: "adj-income",
      boxCode: "INC",
      label: "Adjusted gross income (TaRMS basis)",
      hint:
        ruleMode === "50_50_basis"
          ? "After exempt income/recoupments, split 50% USD / 50% ZiG under Par. 1A"
          : "Retained in Currency of Trade under Par. 1B",
      usd: result.adjusted_income_usd,
      zig: result.adjusted_income_zig,
    }),
    makeRow({
      id: "adj-deductions",
      boxCode: "DED",
      label: "Allowable deductions (net of add-backs)",
      hint: "Includes capital allowances & allowable reliefs, less non-deductible add-backs",
      usd: result.adjusted_deductions_usd,
      zig: result.adjusted_deductions_zig,
    }),
    makeRow({
      id: "taxable-profit",
      boxCode: "PROFIT",
      label: "Estimated annual taxable profit",
      hint:
        input && (input.assessed_loss_usd > 0 || input.assessed_loss_zig > 0)
          ? `After assessed loss b/f (${money(input.assessed_loss_usd, "USD")} / ${money(input.assessed_loss_zig, "ZIG")})`
          : undefined,
      usd: result.taxable_profit_usd,
      zig: result.taxable_profit_zig,
    })
  );

  const hasAppliedSportsCredit = sportsAppliedUsd > 0 || sportsAppliedZig > 0;
  if (hasAppliedSportsCredit) {
    rows.push(
      makeRow({
        id: "gross-income-tax",
        boxCode: "IT0",
        label:
          taxRatePct !== null
            ? `Gross income tax (${Number(taxRatePct.toFixed(2))}%)`
            : "Gross income tax before Section 13C",
        usd: grossItUsd,
        zig: grossItZig,
      }),
      makeRow({
        id: "sec-13c",
        boxCode: "13C",
        label: "Less Section 13C sports credit applied",
        hint: input?.sports_evidence_reference ? `Ref: ${input.sports_evidence_reference}` : undefined,
        usd: sportsAppliedUsd,
        zig: sportsAppliedZig,
      })
    );
  }

  rows.push(
    makeRow({
      id: "income-tax",
      boxCode: "IT",
      label: hasAppliedSportsCredit
        ? "Net income tax payable (after Section 13C)"
        : taxRatePct !== null
          ? `Income tax (${Number(taxRatePct.toFixed(2))}%)`
          : "Income tax payable",
      usd: result.tax_payable_usd,
      zig: result.tax_payable_zig,
    }),
    makeRow({
      id: "aids-levy",
      boxCode: "AL",
      label:
        aidsLevyPct !== null
          ? `AIDS levy (${Number(aidsLevyPct.toFixed(2))}% of ${hasAppliedSportsCredit ? "net " : ""}income tax)`
          : "AIDS levy",
      usd: result.aids_levy_usd,
      zig: result.aids_levy_zig,
    }),
    makeRow({
      id: "total-annual-tax",
      boxCode: "TAX",
      label: "Total annual estimated tax (IT + AL)",
      usd: result.total_tax_usd,
      zig: result.total_tax_zig,
    }),
    makeRow({
      id: "cum-target",
      boxCode: `Q${result.quarter}`,
      label: `Cumulative QPD${result.quarter} target (${percent(result.cumulative_percentage)})`,
      usd: result.cumulative_due_usd,
      zig: result.cumulative_due_zig,
    }),
    makeRow({
      id: "prior-paid",
      boxCode: "PREV",
      label: "Less confirmed prior QPD instalments",
      usd: result.previous_paid_usd,
      zig: result.previous_paid_zig,
    })
  );

  const whtUsd = input?.withholding_credits_usd ?? 0;
  const whtZig = input?.withholding_credits_zig ?? 0;
  if (whtUsd > 0 || whtZig > 0) {
    rows.push(
      makeRow({
        id: "wht",
        boxCode: "WHT",
        label: "Less creditable withholding tax",
        hint: input?.withholding_credit_reference ? `Cert ref: ${input.withholding_credit_reference}` : undefined,
        usd: whtUsd,
        zig: whtZig,
      })
    );
  }

  rows.push(
    makeRow({
      id: "net-payable",
      boxCode: "PAY",
      label: `Net QPD${result.quarter} payable now`,
      usd: result.net_payable_usd,
      zig: result.net_payable_zig,
      emphasis: true,
    })
  );

  const checklist = [
    `Submit ITF12C / QPD${result.quarter} return on the TaRMS Self-Service Portal by ${returnDueDate} (5 days before payment due date).`,
    `Remit ${money(result.net_payable_usd, "USD")} and ${money(result.net_payable_zig, "ZIG")} under the matching TaRMS tax-head currency accounts by ${paymentDueDate}.`,
  ];
  if (whtUsd > 0 || whtZig > 0) {
    checklist.push(
      input?.withholding_credit_reference
        ? `Retain withholding tax certificate ${input.withholding_credit_reference} for ZIMRA TaRMS verification.`
        : "Keep valid non-final withholding tax certificates ready to substantiate WHT credits on TaRMS."
    );
  }
  if (
    hasAppliedSportsCredit ||
    sportsCarriedForwardUsd > 0 ||
    sportsCarriedForwardZig > 0 ||
    sportsAddedToLossUsd > 0 ||
    sportsAddedToLossZig > 0
  ) {
    checklist.push(
      "Retain Section 13C expenditure invoices, SRC registration or Rural District Council proof, and tax/NSSA clearance evidence."
    );
  }
  if (sportsCarriedForwardUsd > 0 || sportsCarriedForwardZig > 0) {
    checklist.push(
      `Carry forward unused Section 13C credit (${money(sportsCarriedForwardUsd, "USD")} / ${money(sportsCarriedForwardZig, "ZIG")}) to the next tax year's working papers.`
    );
  }
  if (sportsAddedToLossUsd > 0 || sportsAddedToLossZig > 0) {
    checklist.push(
      `Record ${money(sportsAddedToLossUsd, "USD")} / ${money(sportsAddedToLossZig, "ZIG")} of current-year Section 13C expenditure as an addition to assessed loss carried forward.`
    );
  }

  return {
    quarter: result.quarter,
    quarterLabel: `QPD${result.quarter}`,
    taxYear,
    ruleMode,
    assessmentBasisLabel,
    returnDueDate,
    paymentDueDate,
    exchangeRate: input?.exchange_rate ?? null,
    taxRatePct,
    aidsLevyPct,
    isNotice58: false,
    rows,
    checklist,
  };
}

export function formatTarmsClipboardSummary(sheet: TarmsFilingSheet): string {
  const header = [
    `ZIMRA TaRMS ${sheet.quarterLabel}${sheet.taxYear ? ` (${sheet.taxYear})` : ""}`,
    `Basis: ${sheet.assessmentBasisLabel}`,
    `Return Due: ${sheet.returnDueDate} | Payment Due: ${sheet.paymentDueDate}`,
    sheet.exchangeRate ? `Auction Rate: ${sheet.exchangeRate} ZiG/USD` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const lines = sheet.rows.map((r) =>
    r.usdOnly
      ? `[${r.boxCode}] ${r.label}: USD ${r.usdCopyValue}`
      : `[${r.boxCode}] ${r.label}: USD ${r.usdCopyValue} | ZiG ${r.zigCopyValue}`
  );

  return `${header}\n\n${lines.join("\n")}`;
}
