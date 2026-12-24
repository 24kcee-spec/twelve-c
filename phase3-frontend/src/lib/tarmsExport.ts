import { formatExchangeRateProvenance, money, percent } from "./format";
import { QpdResultJson, QpdRuleMode, QpdStoredInput } from "./types";
import { resolveWithholdingBreakdown } from "./zimraMath";

const RETURN_DUE_FULL = ["20 March", "20 June", "20 September", "15 December"];
const PAYMENT_DUE_FULL = ["25 March", "25 June", "25 September", "20 December"];
const INSTALMENT_PCTS = [0.1, 0.25, 0.3, 0.35];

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
  ruleVersion?: string;
  statutoryRef?: string;
  ruleMode: QpdRuleMode;
  assessmentBasisLabel: string;
  returnDueDate: string;
  paymentDueDate: string;
  exchangeRate: number | null;
  exchangeRateSource?: string | null;
  exchangeRateDate?: string | null;
  exchangeRateOrigin?: "user_entered" | "retrieved" | null;
  exchangeRateProvenance?: string;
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
  const quarterPct = result.quarter_percentage ?? INSTALMENT_PCTS[idx] ?? 0.25;

  const returnDueRaw = result.return_due_date ?? RETURN_DUE_FULL[idx] ?? "20 March";
  const paymentDueRaw = result.due_date ?? PAYMENT_DUE_FULL[idx] ?? "25 March";
  const returnDueDate = taxYear && !/\b\d{4}\b/.test(returnDueRaw) ? `${returnDueRaw} ${taxYear}` : returnDueRaw;
  const paymentDueDate = taxYear && !/\b\d{4}\b/.test(paymentDueRaw) ? `${paymentDueRaw} ${taxYear}` : paymentDueRaw;

  const ruleVersion = result.rule_version || undefined;
  const statutoryRef =
    taxYear === 2026
      ? "ITA s72 · PN 17/36/58 of 2026 · SI 81/2025"
      : taxYear && taxYear > 2026
        ? "ITA s72 · 2026.2 rules carried forward"
        : taxYear && taxYear < 2025
          ? "ITA s72 · 2025.1 baseline carried forward"
          : taxYear
            ? `ITA s72 · ${taxYear} rule set`
            : "ITA s72";

  const assessmentBasisLabel = isNotice58
    ? "Public Notice 58 of 2026 — Fixed unregistered-trader QPD"
    : ruleMode === "50_50_basis"
      ? "Par. 1A (50:50 basis) — USD sales exceed 50%"
      : ruleMode === "currency_of_trade"
        ? "Par. 1B (Currency of Trade) — USD sales 50% or less"
        : "Zero income — Currency of Trade";

  const otherCreditsAppliedUsd = result.other_credits_applied_usd ?? 0;
  const otherCreditsAppliedZig = result.other_credits_applied_zig ?? 0;
  const sportsOpeningUsd = result.sports_credit_opening_usd ?? input?.sports_credit_brought_forward_usd ?? 0;
  const sportsOpeningZig = result.sports_credit_opening_zig ?? input?.sports_credit_brought_forward_zig ?? 0;
  const sportsEligibleUsd = result.sports_credit_eligible_usd ?? 0;
  const sportsEligibleZig = result.sports_credit_eligible_zig ?? 0;
  const sportsAppliedUsd = result.sports_credit_applied_usd ?? 0;
  const sportsAppliedZig = result.sports_credit_applied_zig ?? 0;
  const sportsCarriedForwardUsd = result.sports_credit_carried_forward_usd ?? 0;
  const sportsCarriedForwardZig = result.sports_credit_carried_forward_zig ?? 0;
  const sportsAddedToLossUsd = result.sports_credit_added_to_assessed_loss_usd ?? 0;
  const sportsAddedToLossZig = result.sports_credit_added_to_assessed_loss_zig ?? 0;

  const grossItUsd =
    result.income_tax_before_credits_usd ??
    Math.round((result.tax_payable_usd + otherCreditsAppliedUsd + sportsAppliedUsd) * 100) / 100;
  const grossItZig =
    result.income_tax_before_credits_zig ??
    Math.round((result.tax_payable_zig + otherCreditsAppliedZig + sportsAppliedZig) * 100) / 100;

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
      ruleVersion,
      statutoryRef,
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
        `Review and submit the QPD${result.quarter} return through the official ZIMRA TaRMS process by ${returnDueDate}; make the required payment through an official ZIMRA channel by ${paymentDueDate}. Twelve C does not submit or remit funds.`,
        "Confirm ZIMRA registration status before each due date: applying for or obtaining ZIMRA registration before the due date moves the business onto standard self-assessment QPD rules.",
        "Independent calculation aid (Twelve C) — not affiliated with ZIMRA or TaRMS. Verify all figures on the official TaRMS portal before submitting or paying.",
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

  const origIncomeUsd = result.original_income_usd ?? input?.usd_sales ?? result.adjusted_income_usd;
  const excessUsdTransferred =
    result.fifty_fifty_excess_usd_transferred ??
    (ruleMode === "50_50_basis" ? Math.max(0, origIncomeUsd - result.adjusted_income_usd) : 0);

  rows.push(
    makeRow({
      id: "adj-income",
      boxCode: "INC",
      label: "Adjusted gross income (TaRMS basis)",
      hint:
        ruleMode === "50_50_basis"
          ? excessUsdTransferred > 0.01
            ? `After exempt/recoupments; ${money(excessUsdTransferred, "USD")} excess USD income converted at ${input?.exchange_rate ?? "active"} and split 50% USD / 50% ZiG under Par. 1A`
            : "After exempt income/recoupments, split 50% USD / 50% ZiG under Par. 1A"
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

  const hasAppliedOtherCredits = otherCreditsAppliedUsd > 0 || otherCreditsAppliedZig > 0;
  const hasAppliedSportsCredit = sportsAppliedUsd > 0 || sportsAppliedZig > 0;
  const hasAnyPreLevyCredits = hasAppliedOtherCredits || hasAppliedSportsCredit;

  if (hasAnyPreLevyCredits) {
    rows.push(
      makeRow({
        id: "gross-income-tax",
        boxCode: "IT0",
        label:
          taxRatePct !== null
            ? `Gross income tax (${Number(taxRatePct.toFixed(2))}%)`
            : "Gross income tax before pre-levy credits",
        usd: grossItUsd,
        zig: grossItZig,
      })
    );
  }

  if (hasAppliedOtherCredits) {
    rows.push(
      makeRow({
        id: "other-credits",
        boxCode: "CRD",
        label: "Less other eligible tax credits & DTR",
        hint: input?.other_tax_credit_reference ? `Ref: ${input.other_tax_credit_reference}` : undefined,
        usd: otherCreditsAppliedUsd,
        zig: otherCreditsAppliedZig,
      })
    );
  }

  if (hasAppliedSportsCredit) {
    const ledgerParts: string[] = [];
    if (sportsOpeningUsd > 0 || sportsOpeningZig > 0) {
      ledgerParts.push(`Opening b/f ${money(sportsOpeningUsd, "USD")} / ${money(sportsOpeningZig, "ZIG")}`);
    }
    if (sportsEligibleUsd > 0 || sportsEligibleZig > 0) {
      ledgerParts.push(`Eligible ${money(sportsEligibleUsd, "USD")} / ${money(sportsEligibleZig, "ZIG")}`);
    }
    if (sportsCarriedForwardUsd > 0 || sportsCarriedForwardZig > 0) {
      ledgerParts.push(`Closing c/f ${money(sportsCarriedForwardUsd, "USD")} / ${money(sportsCarriedForwardZig, "ZIG")}`);
    }
    if (input?.sports_evidence_reference) {
      ledgerParts.push(`Ref: ${input.sports_evidence_reference}`);
    }
    ledgerParts.push("Requires supporting evidence review");
    rows.push(
      makeRow({
        id: "sec-13c",
        boxCode: "13C",
        label: "Less Section 13C sports credit applied",
        hint: ledgerParts.join(" · "),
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
        : hasAppliedOtherCredits
          ? "Net income tax payable (after tax credits)"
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
          ? `AIDS levy (${Number(aidsLevyPct.toFixed(2))}% of ${hasAnyPreLevyCredits ? "net " : ""}income tax)`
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
      hint: `QPD${result.quarter} instalment share: ${percent(quarterPct)} of estimated annual tax; ${percent(result.cumulative_percentage)} cumulative target`,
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

  const wht = input
    ? resolveWithholdingBreakdown(input)
    : {
        section80Usd: 0,
        section80Zig: 0,
        directorsUsd: 0,
        directorsZig: 0,
        otherUsd: 0,
        otherZig: 0,
        totalUsd: result.withholding_total_usd ?? 0,
        totalZig: result.withholding_total_zig ?? 0,
      };
  const certHint = input?.withholding_credit_reference ? `Cert ref: ${input.withholding_credit_reference}` : undefined;

  if (wht.section80Usd > 0 || wht.section80Zig > 0) {
    rows.push(
      makeRow({
        id: "wht-sec80",
        boxCode: "WHT80",
        label: "Less contract withholding tax (Sec. 80)",
        hint: certHint,
        usd: wht.section80Usd,
        zig: wht.section80Zig,
      })
    );
  }
  if (wht.directorsUsd > 0 || wht.directorsZig > 0) {
    rows.push(
      makeRow({
        id: "wht-directors",
        boxCode: "WHTDR",
        label: "Less directors' fees withholding tax",
        hint: certHint,
        usd: wht.directorsUsd,
        zig: wht.directorsZig,
      })
    );
  }
  if (wht.otherUsd > 0 || wht.otherZig > 0) {
    rows.push(
      makeRow({
        id: "wht",
        boxCode: "WHT",
        label: "Less creditable withholding tax",
        hint: certHint,
        usd: wht.otherUsd,
        zig: wht.otherZig,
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
    `Review the QPD${result.quarter} figures and complete the applicable return step through the official ZIMRA TaRMS process by ${returnDueDate}. Twelve C does not submit the return.`,
    `Use the official ZIMRA payment process for the amounts shown by ${paymentDueDate}; after remitting, record the actual date, currency, amount and reference in the Twelve C payment ledger.`,
  ];
  if (wht.totalUsd > 0 || wht.totalZig > 0) {
    checklist.push(
      input?.withholding_credit_reference
        ? `Retain withholding tax certificate ${input.withholding_credit_reference} for ZIMRA TaRMS verification.`
        : "Keep valid non-final withholding tax certificates ready to substantiate WHT credits on TaRMS."
    );
  }
  if (hasAppliedOtherCredits) {
    checklist.push(
      input?.other_tax_credit_reference
        ? `Retain tax credit / double-taxation relief support (${input.other_tax_credit_reference}) for Commissioner verification.`
        : "Retain statutory tax credit / double-taxation relief schedules for verification."
    );
  }
  if (
    hasAppliedSportsCredit ||
    sportsOpeningUsd > 0 ||
    sportsOpeningZig > 0 ||
    sportsCarriedForwardUsd > 0 ||
    sportsCarriedForwardZig > 0 ||
    sportsAddedToLossUsd > 0 ||
    sportsAddedToLossZig > 0
  ) {
    checklist.push(
      "Retain Section 13C expenditure invoices, SRC registration or Rural District Council proof, and tax/NSSA clearance evidence (claim requires supporting evidence review)."
    );
    if (sportsEligibleZig > 0 && input?.sports_exchange_rate_source) {
      checklist.push(`Section 13C ZiG cap conversion rate source recorded: ${input.sports_exchange_rate_source}.`);
    }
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
  checklist.push(
    "Independent calculation aid (Twelve C) — not affiliated with ZIMRA or TaRMS. Verify all figures on the official TaRMS portal before submitting or paying."
  );

  return {
    quarter: result.quarter,
    quarterLabel: `QPD${result.quarter}`,
    taxYear,
    ruleVersion,
    statutoryRef,
    ruleMode,
    assessmentBasisLabel,
    returnDueDate,
    paymentDueDate,
    exchangeRate: input?.exchange_rate ?? null,
    exchangeRateSource: input?.exchange_rate_source ?? null,
    exchangeRateDate: input?.exchange_rate_date ?? null,
    exchangeRateOrigin: input?.exchange_rate_origin ?? null,
    exchangeRateProvenance: formatExchangeRateProvenance({
      source: input?.exchange_rate_source,
      date: input?.exchange_rate_date,
      origin: input?.exchange_rate_origin,
    }),
    taxRatePct,
    aidsLevyPct,
    isNotice58: false,
    rows,
    checklist,
  };
}

export function formatTarmsClipboardSummary(sheet: TarmsFilingSheet): string {
  const header = [
    `ZIMRA TaRMS ${sheet.quarterLabel}${sheet.taxYear ? ` (${sheet.taxYear})` : ""} · W4 TaRMS preparation`,
    `Basis: ${sheet.assessmentBasisLabel}`,
    sheet.ruleVersion ? `Rule Version: v${sheet.ruleVersion}${sheet.statutoryRef ? ` (${sheet.statutoryRef})` : ""}` : null,
    `Return Due: ${sheet.returnDueDate} | Payment Due: ${sheet.paymentDueDate}`,
    sheet.exchangeRate
      ? `Exchange Rate: 1 USD = ${sheet.exchangeRate} ZiG${sheet.exchangeRateProvenance ? ` (${sheet.exchangeRateProvenance})` : ""}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");

  const lines = sheet.rows.map((r) =>
    r.usdOnly
      ? `[${r.boxCode}] ${r.label}: USD ${r.usdCopyValue}`
      : `[${r.boxCode}] ${r.label}: USD ${r.usdCopyValue} | ZiG ${r.zigCopyValue}`
  );

  return `${header}\n\n${lines.join("\n")}\n\nNote: Independent calculation aid (Twelve C) — not affiliated with ZIMRA or TaRMS. Payments and Section 13C claims are self-reported and not independently verified against a bank, SRC, NSSA, or ZIMRA.`;
}
