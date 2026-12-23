"use client";

import { ReactNode, useEffect, useRef, useState } from "react";
import { InstalmentStatus } from "@/components/QuarterWheel";
import { CurrencySplitBars } from "@/components/CurrencySplitBars";
import { Disclosure } from "@/components/ui";
import { formatExchangeRateProvenance, money, percent } from "@/lib/format";
import { useCountUp } from "@/lib/useCountUp";
import { QpdResultJson, QpdStoredInput } from "@/lib/types";
import { getConfirmedPaidAmounts, getQuarterReconciliationStatus, QUARTER_DATES, startOfDay } from "@/lib/qpdStatus";
import { getTaxRules, resolveWithholdingBreakdown } from "@/lib/zimraMath";
import { buildTarmsFilingSheet, formatTarmsClipboardSummary } from "@/lib/tarmsExport";

const RETURN_DATES = ["20 Mar", "20 Jun", "20 Sep", "15 Dec"];
const DATES = ["25 Mar", "25 Jun", "25 Sep", "20 Dec"];
const QUARTER_INCREMENTAL = [0.1, 0.25, 0.3, 0.35];

type ScheduleRowStatus = InstalmentStatus | "projected";

/** A dense two-currency ledger row with optional 1-line explanation note. */
function Row({
  label,
  explanation,
  usd,
  zig,
  strong = false,
  muted = false,
}: {
  label: string;
  explanation?: string;
  usd: number;
  zig: number | null;
  strong?: boolean;
  muted?: boolean;
}) {
  const usdAnim = useCountUp(usd);
  const zigAnim = useCountUp(zig ?? 0);
  return (
    <div
      className={`flex items-start justify-between gap-2 py-2.5 text-sm ${
        strong ? "border-y-2 border-ink" : "border-b border-line"
      }`}
    >
      <div className="min-w-0 pr-2">
        <span className={`block ${muted ? "text-ink-faint" : strong ? "font-semibold text-ink" : "text-ink-soft"}`}>
          {label}
        </span>
        {explanation && (
          <span className="mt-0.5 block text-[11px] leading-snug text-ink-faint">{explanation}</span>
        )}
      </div>
      <div className="flex shrink-0 gap-3 pt-0.5 font-mono tabular-nums sm:gap-6">
        <span className={`w-20 whitespace-nowrap text-right text-brass sm:w-24 ${strong ? "font-semibold" : ""}`}>
          {money(usdAnim, "USD")}
        </span>
        <span className={`w-28 whitespace-nowrap text-right text-zig sm:w-36 ${strong ? "font-semibold" : ""}`}>
          {zig === null ? "\u2014" : money(zigAnim, "ZIG")}
        </span>
      </div>
    </div>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="pb-1.5 pt-4 text-xs font-semibold text-brass first:pt-0">{children}</div>;
}

function CurrencyPair({
  usd,
  zig,
  notice58 = false,
  prominent = false,
}: {
  usd: number;
  zig: number;
  notice58?: boolean;
  prominent?: boolean;
}) {
  const amountClass = prominent ? "text-lg font-semibold sm:text-xl" : "text-sm font-semibold";
  return (
    <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 font-mono tabular-nums">
      <span className="inline-flex items-baseline gap-1.5">
        <span className="font-sans text-[10px] uppercase tracking-wide text-ink-faint">USD</span>
        <span className={amountClass + " text-brass"}>{money(usd, "USD")}</span>
      </span>
      {!notice58 && (
        <span className="inline-flex items-baseline gap-1.5">
          <span className="font-sans text-[10px] uppercase tracking-wide text-ink-faint">ZiG</span>
          <span className={amountClass + " text-zig"}>{money(zig, "ZIG")}</span>
        </span>
      )}
    </div>
  );
}

const STATUS_META: Record<ScheduleRowStatus, { label: string; className: string; icon: "check" | "ring" }> = {
  paid: { label: "Paid", className: "text-seal font-semibold", icon: "check" },
  overdue: { label: "Overdue", className: "text-danger font-semibold", icon: "ring" },
  active: { label: "Due now", className: "text-danger", icon: "ring" },
  upcoming: { label: "Upcoming", className: "text-ink-faint", icon: "ring" },
  projected: { label: "Projected", className: "text-ink-faint", icon: "ring" },
};

function StatusIcon({ kind }: { kind: "check" | "ring" }) {
  if (kind === "check") {
    return (
      <svg
        className="inline-block h-3.5 w-3.5 rounded-full bg-seal p-[3px] text-surface"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="4"
      >
        <path d="M20 6 9 17l-5-5" />
      </svg>
    );
  }
  return <span className="inline-block h-3 w-3 rounded-full border border-ink/30" />;
}

type PaneId = "breakdown" | "split" | "schedule" | "tarms";

export function ResultsPanel({
  result,
  input,
  taxYear,
  actualUsdPaid,
  actualZigPaid,
  paymentConfirmedAt,
  paymentsSlot,
}: {
  result: QpdResultJson;
  input?: QpdStoredInput;
  taxYear: number;
  actualUsdPaid?: number | null;
  actualZigPaid?: number | null;
  paymentConfirmedAt?: string | null;
  paymentsSlot?: ReactNode;
}) {
  const [pane, setPane] = useState<PaneId>("breakdown");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  async function handleCopyValue(key: string, value: string) {
    let copied = false;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const el = document.createElement("textarea");
        el.value = value;
        el.setAttribute("readonly", "");
        el.style.position = "absolute";
        el.style.left = "-9999px";
        document.body.appendChild(el);
        el.select();
        copied = document.execCommand("copy");
        document.body.removeChild(el);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setCopiedKey(key);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 1600);
    }
  }

  const today = startOfDay(new Date());
  const currentQuarterIdx = result.quarter - 1;
  const currentMeta = QUARTER_DATES[currentQuarterIdx] ?? QUARTER_DATES[0];
  const currentDueDate = new Date(taxYear, currentMeta.month, currentMeta.day);
  const { usd: paidUsd, zig: paidZig, confirmed } = getConfirmedPaidAmounts({
    actual_usd_paid: actualUsdPaid ?? null,
    actual_zig_paid: actualZigPaid ?? null,
    payment_confirmed_at: paymentConfirmedAt ?? null,
  });
  const paymentPosition = getQuarterReconciliationStatus({
    hasCalculation: true,
    netDueUsd: result.net_payable_usd,
    netDueZig: result.net_payable_zig,
    actualUsdPaid: actualUsdPaid ?? null,
    actualZigPaid: actualZigPaid ?? null,
    paymentConfirmedAt: paymentConfirmedAt ?? null,
  });
  const currentBalanceUsd = paymentPosition.remainingUsd;
  const currentBalanceZig = paymentPosition.remainingZig;
  const noTaxDue = paymentPosition.noTaxDue;
  const currentPaid = paymentPosition.status === "paid" || paymentPosition.status === "nil_settled";
  const currentOverdue = !currentPaid && currentDueDate < today;
  const overpaidUsd = confirmed ? Math.max(0, paidUsd - Math.max(0, result.net_payable_usd)) : 0;
  const overpaidZig = confirmed ? Math.max(0, paidZig - Math.max(0, result.net_payable_zig)) : 0;

  let currentStatus: ScheduleRowStatus = "upcoming";
  if (currentPaid) currentStatus = "paid";
  else if (currentOverdue) currentStatus = "overdue";
  else if (currentDueDate.getTime() > today.getTime()) currentStatus = "upcoming";
  else currentStatus = "active";

  const paymentHasAmount = paidUsd > 0.005 || paidZig > 0.005;
  const paymentStatusLabel = noTaxDue
    ? "Nil \u00B7 no tax due"
    : currentPaid
      ? "Paid in full"
      : currentOverdue
        ? confirmed && paymentHasAmount
          ? "Overdue · part paid"
          : "Overdue · unpaid"
        : confirmed && paymentHasAmount
          ? "Part payment recorded"
          : confirmed
            ? "Payment record saved · balance remains"
            : currentDueDate.getTime() === today.getTime()
              ? "Due today · unpaid"
              : "Upcoming · not yet paid";
  const paymentStatusTone = noTaxDue || currentPaid
    ? "bg-seal-soft text-seal"
    : currentOverdue
      ? "bg-danger-soft text-danger"
      : confirmed && paymentHasAmount
        ? "bg-zig-soft text-zig"
        : "bg-surface-2 text-ink-soft";

  const isCapped = result.payment_ratio_usd === 0.5 && result.usd_ratio !== 0.5;
  const ruleMode =
    result.rule_mode ??
    (result.usd_ratio === 0 && result.zig_ratio === 0
      ? "zero_income"
      : result.usd_ratio > 0.5
        ? "50_50_basis"
        : "currency_of_trade");
  const isNotice58 = ruleMode === "notice58_fixed_quarterly";
  const quarterPct =
    result.quarter_percentage ??
    (isNotice58 ? 0.25 : QUARTER_INCREMENTAL[currentQuarterIdx] ?? 0.25);

  const otherCreditsAppliedUsd = result.other_credits_applied_usd ?? 0;
  const otherCreditsAppliedZig = result.other_credits_applied_zig ?? 0;
  const sportsAppliedUsd = result.sports_credit_applied_usd ?? 0;
  const sportsAppliedZig = result.sports_credit_applied_zig ?? 0;
  const sportsEligibleUsd = result.sports_credit_eligible_usd ?? 0;
  const sportsEligibleZig = result.sports_credit_eligible_zig ?? 0;
  const sportsOpeningUsd = result.sports_credit_opening_usd ?? (input?.sports_credit_brought_forward_usd ?? 0);
  const sportsOpeningZig = result.sports_credit_opening_zig ?? (input?.sports_credit_brought_forward_zig ?? 0);
  const sportsCarryUsd = result.sports_credit_carried_forward_usd ?? 0;
  const sportsCarryZig = result.sports_credit_carried_forward_zig ?? 0;
  const sportsLossUsd = result.sports_credit_added_to_assessed_loss_usd ?? 0;
  const sportsLossZig = result.sports_credit_added_to_assessed_loss_zig ?? 0;

  const hasOtherCredits = otherCreditsAppliedUsd > 0 || otherCreditsAppliedZig > 0;
  const hasSportsApplied = sportsAppliedUsd > 0 || sportsAppliedZig > 0;
  const hasPreLevyCredits = hasOtherCredits || hasSportsApplied;
  const hasSportsCredit =
    hasSportsApplied ||
    sportsEligibleUsd > 0 ||
    sportsEligibleZig > 0 ||
    sportsOpeningUsd > 0 ||
    sportsOpeningZig > 0 ||
    sportsCarryUsd > 0 ||
    sportsCarryZig > 0 ||
    sportsLossUsd > 0 ||
    sportsLossZig > 0;

  const grossItUsd =
    result.income_tax_before_credits_usd ??
    Math.round((result.tax_payable_usd + otherCreditsAppliedUsd + sportsAppliedUsd) * 100) / 100;
  const grossItZig =
    result.income_tax_before_credits_zig ??
    Math.round((result.tax_payable_zig + otherCreditsAppliedZig + sportsAppliedZig) * 100) / 100;

  const wht = input
    ? resolveWithholdingBreakdown(input)
    : {
        section80Usd: 0,
        section80Zig: 0,
        directorsUsd: 0,
        directorsZig: 0,
        otherUsd: result.withholding_total_usd ?? 0,
        otherZig: result.withholding_total_zig ?? 0,
        totalUsd: result.withholding_total_usd ?? 0,
        totalZig: result.withholding_total_zig ?? 0,
      };
  const hasAnyWht = wht.totalUsd > 0 || wht.totalZig > 0;

  const taxRatePct =
    result.taxable_profit_usd > 0
      ? (grossItUsd / result.taxable_profit_usd) * 100
      : result.taxable_profit_zig > 0
        ? (grossItZig / result.taxable_profit_zig) * 100
        : input?.tax_rate !== undefined
          ? input.tax_rate * 100
          : null;
  const aidsRatePct =
    result.tax_payable_usd > 0
      ? (result.aids_levy_usd / result.tax_payable_usd) * 100
      : result.tax_payable_zig > 0
        ? (result.aids_levy_zig / result.tax_payable_zig) * 100
        : input?.aids_levy_rate !== undefined
          ? input.aids_levy_rate * 100
          : null;

  const usdAdj = input?.usd_adjustments;
  const zigAdj = input?.zig_adjustments;
  const usdAddbacks = usdAdj
    ? usdAdj.depreciation + usdAdj.unapproved_donations + usdAdj.entertainment + usdAdj.fines_penalties
    : 0;
  const zigAddbacks = zigAdj
    ? zigAdj.depreciation + zigAdj.unapproved_donations + zigAdj.entertainment + zigAdj.fines_penalties
    : 0;
  const usdAllowableOther = usdAdj ? usdAdj.finance_costs + usdAdj.scrapping_allowance : 0;
  const zigAllowableOther = zigAdj ? zigAdj.finance_costs + zigAdj.scrapping_allowance : 0;
  const usdOpEx = input
    ? input.usd_expenses.cost_of_sales + input.usd_expenses.salaries + input.usd_expenses.other_expenses
    : 0;
  const zigOpEx = input
    ? input.zig_expenses.cost_of_sales + input.zig_expenses.salaries + input.zig_expenses.other_expenses
    : 0;
  const originalIncomeUsd = result.original_income_usd ?? result.adjusted_income_usd;
  const originalIncomeZig = result.original_income_zig ?? result.adjusted_income_zig;
  const originalDedUsd = result.original_deductions_usd ?? result.adjusted_deductions_usd;
  const originalDedZig = result.original_deductions_zig ?? result.adjusted_deductions_zig;
  const excessUsdTransferred =
    result.fifty_fifty_excess_usd_transferred ??
    (ruleMode === "50_50_basis" ? Math.max(0, originalIncomeUsd - result.adjusted_income_usd) : 0);
  const exchangeRate = input?.exchange_rate ?? null;

  const fallbackTaxRatio = 1 / (1 + (aidsRatePct ?? 3) / 100);
  const scheduleRows = result.schedule.map((inst, i) => {
    const isCurrentQuarter = i === currentQuarterIdx;
    const taxRatio =
      result.total_tax_usd > 0
        ? result.tax_payable_usd / result.total_tax_usd
        : result.total_tax_zig > 0
          ? result.tax_payable_zig / result.total_tax_zig
          : fallbackTaxRatio;
    const incomeTaxUsd = inst.income_tax_usd ?? Math.round(inst.usd * taxRatio * 100) / 100;
    const aidsLevyUsd = inst.aids_levy_usd ?? Math.max(0, Math.round((inst.usd - incomeTaxUsd) * 100) / 100);
    const incomeTaxZig = inst.income_tax_zig ?? Math.round(inst.zig * taxRatio * 100) / 100;
    const aidsLevyZig = inst.aids_levy_zig ?? Math.max(0, Math.round((inst.zig - incomeTaxZig) * 100) / 100);
    return {
      label: `Q${i + 1}`,
      returnDate: inst.return_date ?? RETURN_DATES[i] ?? "",
      date: DATES[i] ?? inst.label,
      percentage: inst.percentage,
      amountUsd: inst.usd,
      amountZig: inst.zig,
      incomeTaxUsd,
      aidsLevyUsd,
      incomeTaxZig,
      aidsLevyZig,
      status: isCurrentQuarter ? currentStatus : ("projected" as ScheduleRowStatus),
    };
  });

  const notice58PerQuarterUsd = result.schedule[0]?.usd ?? result.net_payable_usd;
  const fmtRatePct = (pct: number) => `${Number(pct.toFixed(2))}%`;

  const tarmsSheet = buildTarmsFilingSheet(result, input, taxYear);

  let resolvedRuleVersion = result.rule_version ?? "";
  if (!resolvedRuleVersion) {
    try {
      resolvedRuleVersion = getTaxRules(taxYear).ruleVersion;
    } catch {
      resolvedRuleVersion = String(taxYear);
    }
  }
  const statutoryRef =
    taxYear === 2026
      ? "ITA s72 · PN 17/36/58 of 2026 · SI 81/2025"
      : `ITA s72 · ${taxYear} rule set`;
  const ruleBasisShort =
    ruleMode === "notice58_fixed_quarterly"
      ? "Public Notice 58 of 2026 (fixed USD)"
      : ruleMode === "50_50_basis"
        ? "Par. 1A · 50:50 basis"
        : ruleMode === "currency_of_trade"
          ? "Par. 1B · Currency of trade"
          : "Zero income";

  const panes: { id: PaneId; code: string; label: string }[] = [
    { id: "breakdown", code: "W1", label: "Tax computation" },
    { id: "split", code: "W2", label: "Currency split" },
    { id: "schedule", code: "W3", label: "QPD schedule" },
    { id: "tarms", code: "W4", label: "TaRMS preparation" },
  ];
  const activePaneMeta = panes.find((pn) => pn.id === pane) ?? panes[0];

  return (
    <div className="border border-ink/15 bg-surface">
      <section aria-labelledby="qpd-result-title" className="border-b border-ink/15 bg-paper/45 px-4 py-4 sm:px-5 sm:py-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-brass">
              QPD{result.quarter} result · {taxYear}
            </p>
            <h2 id="qpd-result-title" className="mt-1 font-display text-xl font-semibold text-ink sm:text-2xl">
              Amount due for this quarter
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-soft">
              {isNotice58
                ? "Fixed quarterly USD obligation under Public Notice 58 of 2026."
                : "Net QPD amount after the cumulative target, confirmed prior-quarter payments and eligible withholding credits."}
            </p>
            <p className="mt-2 text-[11px] text-ink-faint">
              Return due {currentMeta.returnShort} {taxYear} · Payment due {currentMeta.short} {taxYear}
            </p>
          </div>
          <span role="status" className={"shrink-0 rounded-full px-3 py-1.5 text-[11px] font-semibold " + paymentStatusTone}>
            {paymentStatusLabel}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <article className="min-w-0 rounded-md border border-line bg-surface px-3.5 py-3">
            <p className="text-xs font-medium text-ink-faint">Net payable now</p>
            <CurrencyPair usd={result.net_payable_usd} zig={result.net_payable_zig} notice58={isNotice58} prominent />
            <p className="mt-2 text-[11px] leading-relaxed text-ink-faint">
              Amount due for QPD{result.quarter}, not the full-year tax estimate.
            </p>
          </article>

          <article className="min-w-0 rounded-md border border-line bg-surface px-3.5 py-3">
            <p className="text-xs font-medium text-ink-faint">Payment recorded for this QPD</p>
            {confirmed ? (
              <CurrencyPair usd={paidUsd} zig={paidZig} notice58={isNotice58} />
            ) : (
              <p className="mt-2 text-sm font-semibold text-ink-soft">Not recorded</p>
            )}
            <p className="mt-2 text-[11px] leading-relaxed text-ink-faint">
              {confirmed && paymentConfirmedAt
                ? "Recorded on " + new Date(paymentConfirmedAt).toLocaleDateString("en-ZW", { day: "numeric", month: "short", year: "numeric" }) + "."
                : "No current-quarter payment has been confirmed."}
            </p>
          </article>

          <article className="min-w-0 rounded-md border border-ink/15 bg-surface-2/55 px-3.5 py-3">
            <p className="text-xs font-medium text-ink-faint">Remaining balance</p>
            {noTaxDue ? (
              <p className="mt-2 text-sm font-semibold text-seal">Nil {"\u00B7"} no tax due</p>
            ) : (
              <CurrencyPair usd={currentBalanceUsd} zig={currentBalanceZig} notice58={isNotice58} prominent />
            )}
            {(overpaidUsd > 0.005 || overpaidZig > 0.005) && (
              <p className="mt-2 text-[11px] leading-relaxed text-seal">
                Overpaid
                {overpaidUsd > 0.005 ? " · " + money(overpaidUsd, "USD") : ""}
                {overpaidZig > 0.005 ? " · " + money(overpaidZig, "ZIG") : ""}
              </p>
            )}
            {!noTaxDue && overpaidUsd <= 0.005 && overpaidZig <= 0.005 && (
              <p className="mt-2 text-[11px] leading-relaxed text-ink-faint">
                {confirmed ? "Net payable less this quarter's confirmed payment." : "Full net payable remains outstanding until a payment is recorded."}
              </p>
            )}
          </article>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 border-t border-line pt-3 sm:grid-cols-2">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint">
              {isNotice58 ? "Annual fixed obligation" : "Annual tax chargeable"}
            </p>
            <CurrencyPair usd={result.total_tax_usd} zig={result.total_tax_zig} notice58={isNotice58} />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint">
              {isNotice58 ? "Cumulative fixed obligation" : "Cumulative QPD target · " + percent(result.cumulative_percentage)}
            </p>
            <CurrencyPair usd={result.cumulative_due_usd} zig={result.cumulative_due_zig} notice58={isNotice58} />
            <p className="mt-1 text-[11px] text-ink-faint">
              {isNotice58 ? "Fixed amount through this quarter." : "This quarter adds " + percent(quarterPct) + " to the annual target."}
            </p>
          </div>
        </div>

        {exchangeRate && !isNotice58 && (() => {
          const rateProv = formatExchangeRateProvenance({
            source: input?.exchange_rate_source,
            date: input?.exchange_rate_date,
            origin: input?.exchange_rate_origin,
          });
          return (
            <p className="mt-3 text-[11px] font-mono tabular-nums text-ink-faint">
              Exchange rate applied: 1 USD = {exchangeRate} ZiG
              {rateProv ? ` · ${rateProv}` : ""}
            </p>
          );
        })()}
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-label={isNotice58 ? "Public Notice 58 quarter progress" : "Cumulative QPD target progress"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, isNotice58 ? result.quarter * 25 : result.cumulative_percentage * 100)}>
          <div
            className="h-full rounded-full bg-ink"
            style={{
              width: Math.min(100, isNotice58 ? result.quarter * 25 : result.cumulative_percentage * 100) + "%",
            }}
          />
        </div>

        <div
          role="note"
          aria-label="Self-reported verification disclosure"
          className="mt-3 rounded border border-brass/35 bg-paper/90 px-3 py-2 text-[11px] leading-relaxed text-ink-soft"
        >
          <strong className="font-semibold text-ink">Self-reported · not ZIMRA-verified:</strong>{" "}
          Payments recorded here and calculation inputs are user-entered records. Twelve C does not verify payments against a bank, TaRMS, or ZIMRA
          {hasSportsCredit
            ? ", and Section 13C sports credit claims are not verified against SRC, NSSA, or ZIMRA registries. Retain supporting invoices, registration proof, and clearances."
            : "."}
        </div>
      </section>

      {/* Record only payments that were actually remitted; this is separate from the calculation. */}
      {paymentsSlot}

      <div className="border-b border-ink/15 bg-paper/30">
        <div className="px-4 pt-4 sm:px-5">
          <p className="text-xs font-semibold text-ink">Supporting workpapers</p>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-faint">
            Review the tax computation, currency treatment, quarterly timetable and figures to enter in TaRMS.
          </p>
        </div>
        <div role="tablist" aria-label="QPD supporting workpapers" className="mt-3 flex max-w-full gap-1 overflow-x-auto px-4 sm:px-5">
          {panes.map((pn) => (
            <button
              key={pn.id}
              id={"workpaper-tab-" + pn.id}
              type="button"
              role="tab"
              aria-selected={pane === pn.id}
              aria-controls="workpaper-panel"
              onClick={() => setPane(pn.id)}
              className={"flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-left text-xs font-semibold transition duration-150 sm:text-sm " + (pane === pn.id
                ? "border-seal bg-surface text-ink"
                : "border-transparent text-ink-faint hover:text-ink-soft")}
            >
              <span className="font-mono text-[10px] text-ink-faint">{pn.code}</span>
              <span>{pn.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div
        id="workpaper-panel"
        role="tabpanel"
        aria-labelledby={"workpaper-tab-" + pane}
        className="min-w-0 p-4 sm:p-5">
          {pane === "breakdown" && (
            <div className="fade-in-up">
              <div className="mb-4">
                <h3 className="text-sm font-semibold text-ink">Tax computation bridge</h3>
                <p className="mt-1 text-xs leading-relaxed text-ink-faint">
                  Follow income through allowable deductions, currency treatment, tax credits, levy and the amount payable for this QPD.
                </p>
              </div>
              <div className="mb-1 flex items-center justify-between text-[11px] text-ink-faint">
                <span>Amounts by currency</span>
                <div className="flex shrink-0 gap-3 sm:gap-6">
                  <span className="w-20 text-right sm:w-24">USD</span>
                  <span className="w-28 text-right sm:w-36">{isNotice58 ? "ZiG (n/a)" : "ZiG"}</span>
                </div>
              </div>
              {isNotice58 ? (
                <div>
                  <SectionLabel>Public Notice 58 fixed assessment</SectionLabel>
                  <Row
                    label="Fixed quarterly charge"
                    explanation="Unregistered trader statutory quarterly amount under Public Notice 58 of 2026."
                    usd={notice58PerQuarterUsd}
                    zig={null}
                  />
                  <Row
                    label="Annual fixed obligation (4 QPDs)"
                    usd={result.total_tax_usd}
                    zig={null}
                    muted
                  />
                  <SectionLabel>Instalment reconciliation</SectionLabel>
                  <Row
                    label={`Cumulative obligation through Q${result.quarter}`}
                    usd={result.cumulative_due_usd}
                    zig={null}
                  />
                  <Row label="Less confirmed prior paid" usd={result.previous_paid_usd} zig={null} muted />
                  <Row label="Net payable now" usd={result.net_payable_usd} zig={null} strong />
                </div>
              ) : (
                <div>
                  <SectionLabel>1. Accounting profit &amp; tax bridge</SectionLabel>
                  {input && (
                    <>
                      <Row
                        label="Annualized gross sales"
                        explanation="Entered sales split before exempt income or taxable recoupments."
                        usd={input.usd_sales}
                        zig={input.zig_sales}
                      />
                      {((usdAdj?.exempt_income ?? 0) > 0 || (zigAdj?.exempt_income ?? 0) > 0) && (
                        <Row
                          label="Less exempt / non-taxable income"
                          explanation="Excluded from taxable income."
                          usd={-(usdAdj?.exempt_income ?? 0)}
                          zig={-(zigAdj?.exempt_income ?? 0)}
                          muted
                        />
                      )}
                      {((usdAdj?.recoupments ?? 0) > 0 || (zigAdj?.recoupments ?? 0) > 0) && (
                        <Row
                          label="Plus taxable asset recoupments"
                          explanation="Added back to taxable income on disposal."
                          usd={usdAdj?.recoupments ?? 0}
                          zig={zigAdj?.recoupments ?? 0}
                          muted
                        />
                      )}
                    </>
                  )}
                  <Row
                    label="Pre-split taxable income"
                    explanation={
                      exchangeRate
                        ? `Entered sales split: ${percent(result.usd_ratio)} USD / ${percent(result.zig_ratio)} ZiG at ${exchangeRate} ZiG/USD.`
                        : undefined
                    }
                    usd={originalIncomeUsd}
                    zig={originalIncomeZig}
                  />
                  {input && (
                    <>
                      <Row
                        label="Operating expenses entered"
                        explanation="Cost of sales, salaries, and other operating expenses."
                        usd={usdOpEx}
                        zig={zigOpEx}
                        muted
                      />
                      {(usdAddbacks > 0 || zigAddbacks > 0) && (
                        <Row
                          label="Less non-deductible add-backs"
                          explanation="Depreciation, unapproved donations, entertainment, and fines added back per ITF 12C."
                          usd={-usdAddbacks}
                          zig={-zigAddbacks}
                          muted
                        />
                      )}
                      {(input.usd_expenses.capital_allowances > 0 ||
                        input.zig_expenses.capital_allowances > 0) && (
                        <Row
                          label="Capital allowances (SIA / wear & tear)"
                          explanation="Statutory capital allowances reducing taxable profit."
                          usd={input.usd_expenses.capital_allowances}
                          zig={input.zig_expenses.capital_allowances}
                          muted
                        />
                      )}
                      {(usdAllowableOther > 0 || zigAllowableOther > 0) && (
                        <Row
                          label="Allowable finance costs & scrapping"
                          explanation="Additional allowable tax deductions."
                          usd={usdAllowableOther}
                          zig={zigAllowableOther}
                          muted
                        />
                      )}
                    </>
                  )}
                  <Row
                    label="Pre-split allowable deductions"
                    usd={originalDedUsd}
                    zig={originalDedZig}
                    muted
                  />

                  <SectionLabel>
                    2. Currency split ({ruleMode === "50_50_basis" ? "Par. 1A 50:50 basis" : ruleMode === "currency_of_trade" ? "Par. 1B Currency of Trade" : "Zero income"})
                  </SectionLabel>
                  {ruleMode === "50_50_basis" && (
                    <div className="my-2 rounded border border-brass/30 bg-surface-2/60 px-3 py-2.5 text-xs text-ink-soft">
                      <span className="font-semibold text-ink">Why adjusted figures differ from sales entered: </span>
                      USD income is {percent(result.usd_ratio)} (&gt; 50%), so Public Notices 17, 36 &amp; 58 require splitting the combined tax base 50% USD / 50% ZiG.{" "}
                      <span className="font-mono font-semibold text-ink">
                        {money(excessUsdTransferred, "USD")}
                      </span>{" "}
                      of excess USD income was re-attributed into ZiG
                      {exchangeRate
                        ? ` (${money(excessUsdTransferred * exchangeRate, "ZIG")} at ${exchangeRate} ZiG/USD)`
                        : ""}
                      , and allowable deductions &amp; assessed losses were pooled on the same 50:50 basis.
                    </div>
                  )}
                  <Row
                    label="Adjusted income (assessment basis)"
                    usd={result.adjusted_income_usd}
                    zig={result.adjusted_income_zig}
                  />
                  <Row
                    label="Adjusted deductions (assessment basis)"
                    usd={result.adjusted_deductions_usd}
                    zig={result.adjusted_deductions_zig}
                    muted
                  />
                  {input && (input.assessed_loss_usd > 0 || input.assessed_loss_zig > 0) && (
                    <Row
                      label="Less assessed loss b/f"
                      explanation={
                        ruleMode === "50_50_basis"
                          ? "Pooled with current-year base before the 50:50 split."
                          : "Applied within its matching Currency of Trade."
                      }
                      usd={input.assessed_loss_usd}
                      zig={input.assessed_loss_zig}
                      muted
                    />
                  )}
                  <Row label="Taxable income / profit" usd={result.taxable_profit_usd} zig={result.taxable_profit_zig} strong />

                  <SectionLabel>3. ITF 12C Tax Credits, 3% Levy &amp; Prepayments</SectionLabel>
                  {hasPreLevyCredits && (
                    <Row
                      label={
                        taxRatePct !== null
                          ? `Tax on taxable income (${fmtRatePct(taxRatePct)})`
                          : "Tax on taxable income"
                      }
                      usd={grossItUsd}
                      zig={grossItZig}
                    />
                  )}
                  {hasOtherCredits && (
                    <Row
                      label="Less tax credits & DTR"
                      explanation={
                        input?.other_tax_credit_reference
                          ? `Ref: ${input.other_tax_credit_reference} (applied before 3% AIDS levy).`
                          : "Applied before 3% AIDS levy."
                      }
                      usd={otherCreditsAppliedUsd}
                      zig={otherCreditsAppliedZig}
                      muted
                    />
                  )}
                  {hasSportsApplied && (
                    <Row
                      label="Less Section 13C sports credit applied"
                      explanation="Applied after other credits and before 3% AIDS levy. Requires supporting evidence review."
                      usd={sportsAppliedUsd}
                      zig={sportsAppliedZig}
                      muted
                    />
                  )}
                  <Row
                    label={
                      hasPreLevyCredits
                        ? "Tax due after credits"
                        : taxRatePct !== null
                          ? `Tax due (${fmtRatePct(taxRatePct)})`
                          : "Tax due"
                    }
                    usd={result.tax_payable_usd}
                    zig={result.tax_payable_zig}
                    muted={!hasPreLevyCredits}
                  />
                  <Row
                    label={
                      aidsRatePct !== null
                        ? `AIDS levy (${fmtRatePct(aidsRatePct)} of tax after credits)`
                        : "AIDS levy"
                    }
                    explanation="3% AIDS levy is calculated on income tax after credits, never before credits or on gross income."
                    usd={result.aids_levy_usd}
                    zig={result.aids_levy_zig}
                    muted
                  />
                  <Row label="Total tax chargeable (annual)" usd={result.total_tax_usd} zig={result.total_tax_zig} strong />

                  {hasSportsCredit && (
                    <div className="my-2 rounded border border-line bg-paper/70 px-3 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-ink">Section 13C Credit Ledger</span>
                        <span className="rounded bg-zig-soft px-2 py-0.5 font-mono text-[10px] font-medium text-zig">
                          Requires supporting evidence review
                        </span>
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums text-ink-soft sm:grid-cols-4">
                        <div>
                          <span className="block text-[10px] text-ink-faint">Opening b/f</span>
                          <span>{money(sportsOpeningUsd, "USD")} / {money(sportsOpeningZig, "ZIG")}</span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-ink-faint">Eligible (US$10k cap)</span>
                          <span>{money(sportsEligibleUsd, "USD")} / {money(sportsEligibleZig, "ZIG")}</span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-ink-faint">Applied</span>
                          <span className="text-seal">{money(sportsAppliedUsd, "USD")} / {money(sportsAppliedZig, "ZIG")}</span>
                        </div>
                        <div>
                          <span className="block text-[10px] text-ink-faint">
                            {sportsLossUsd > 0 || sportsLossZig > 0 ? "Added to loss" : "Closing c/f"}
                          </span>
                          <span>
                            {sportsLossUsd > 0 || sportsLossZig > 0
                              ? `${money(sportsLossUsd, "USD")} / ${money(sportsLossZig, "ZIG")}`
                              : `${money(sportsCarryUsd, "USD")} / ${money(sportsCarryZig, "ZIG")}`}
                          </span>
                        </div>
                      </div>
                      {input?.sports_exchange_rate_source && (
                        <p className="mt-1.5 text-[11px] text-ink-faint">
                          ZiG conversion rate source: {input.sports_exchange_rate_source}
                        </p>
                      )}
                      <p className="mt-1.5 text-[11px] leading-snug text-ink-faint">
                        Self-reported Section 13C claim — Twelve C does not connect to SRC, NSSA, or ZIMRA to verify registration, tax clearance, or expenditure evidence.
                      </p>
                    </div>
                  )}

                  <SectionLabel>4. QPD Instalment &amp; Prepayments</SectionLabel>
                  <Row
                    label={`Cumulative QPD${result.quarter} target (${percent(result.cumulative_percentage)})`}
                    explanation={`Includes ${percent(quarterPct)} instalment for QPD${result.quarter}.`}
                    usd={result.cumulative_due_usd}
                    zig={result.cumulative_due_zig}
                  />
                  <Row
                    label="Less confirmed prior QPDs paid"
                    usd={result.previous_paid_usd}
                    zig={result.previous_paid_zig}
                    muted
                  />
                  {(wht.section80Usd > 0 || wht.section80Zig > 0) && (
                    <Row
                      label="Less Section 80 contract WHT"
                      usd={wht.section80Usd}
                      zig={wht.section80Zig}
                      muted
                    />
                  )}
                  {(wht.directorsUsd > 0 || wht.directorsZig > 0) && (
                    <Row
                      label="Less Directors' fees WHT"
                      usd={wht.directorsUsd}
                      zig={wht.directorsZig}
                      muted
                    />
                  )}
                  {(wht.otherUsd > 0 || wht.otherZig > 0) && (
                    <Row
                      label={wht.section80Usd + wht.section80Zig + wht.directorsUsd + wht.directorsZig > 0 ? "Less other creditable WHT" : "Less withholding tax prepayments"}
                      explanation={
                        input?.withholding_credit_reference
                          ? `Cert ref: ${input.withholding_credit_reference}`
                          : undefined
                      }
                      usd={wht.otherUsd}
                      zig={wht.otherZig}
                      muted
                    />
                  )}
                  {hasAnyWht && input?.withholding_credit_reference && (wht.section80Usd + wht.section80Zig + wht.directorsUsd + wht.directorsZig > 0) && (
                    <p className="py-1 text-[11px] text-ink-faint">
                      WHT supporting reference: {input.withholding_credit_reference}
                    </p>
                  )}
                  <Row label="Final net QPD payable now" usd={result.net_payable_usd} zig={result.net_payable_zig} strong />
                </div>
              )}

              <div className="mt-4 border-t border-line pt-1">
                <Disclosure summary="How was this calculated?">
                  {isNotice58 ? (
                    <ol className="list-decimal space-y-2 pl-4 text-xs leading-relaxed text-ink-soft">
                      <li>
                        Public Notice 58 of 2026 applies a fixed quarterly provisional tax obligation of{" "}
                        {money(notice58PerQuarterUsd, "USD")} per QPD for the selected
                        unregistered trader category (not derived from estimated profits or the 10%/35%/65%/100% schedule).
                      </li>
                      <li>
                        Cumulative fixed obligation through Q{result.quarter} ={" "}
                        {money(result.cumulative_due_usd, "USD")}.
                      </li>
                      <li>
                        Net payable now = cumulative due &minus; {money(result.previous_paid_usd, "USD")} already paid in
                        prior quarters ={" "}
                        <span className="font-medium text-ink">
                          {money(result.net_payable_usd, "USD")}
                        </span>
                        .
                      </li>
                    </ol>
                  ) : (
                    <ol className="list-decimal space-y-2 pl-4 text-xs leading-relaxed text-ink-soft">
                      <li>
                        Pre-split sales split {percent(result.usd_ratio)} USD / {percent(result.zig_ratio)} ZiG
                        {exchangeRate ? ` at ${exchangeRate} ZiG per USD` : ""}.{" "}
                        {ruleMode === "50_50_basis"
                          ? `Under ZIMRA Public Notices 17, 36 & 58 of 2026 (Par. 1A), USD exceeds 50%, so ${money(excessUsdTransferred, "USD")} is transferred to ZiG to produce a 50/50 USD and ZiG base.`
                          : ruleMode === "currency_of_trade"
                            ? "Under Par. 1B, USD is 50% or less, so USD and ZiG revenues and deductions remain in their own Currency of Trade."
                            : "No taxable sales were entered."}
                      </li>
                      <li>
                        Taxable profit (after exempt/recoupments, non-deductible add-backs, capital allowances, and assessed losses b/f) ={" "}
                        {money(result.taxable_profit_usd, "USD")} / {money(result.taxable_profit_zig, "ZIG")}.
                      </li>
                      <li>
                        Gross tax ({taxRatePct !== null ? `${taxRatePct.toFixed(2)}%` : "rate"}) ={" "}
                        {money(grossItUsd, "USD")} / {money(grossItZig, "ZIG")}, reduced by pre-levy tax credits &amp; Section 13C to{" "}
                        {money(result.tax_payable_usd, "USD")} / {money(result.tax_payable_zig, "ZIG")}.
                      </li>
                      <li>
                        AIDS levy ({aidsRatePct !== null ? `${aidsRatePct.toFixed(2)}%` : "3%"} of tax due after credits) ={" "}
                        {money(result.aids_levy_usd, "USD")} / {money(result.aids_levy_zig, "ZIG")}. Total annual tax ={" "}
                        {money(result.total_tax_usd, "USD")} / {money(result.total_tax_zig, "ZIG")}.
                      </li>
                      <li>
                        QPD{result.quarter} ({percent(quarterPct)} instalment · {percent(result.cumulative_percentage)} cumulative) ={" "}
                        {money(result.cumulative_due_usd, "USD")} / {money(result.cumulative_due_zig, "ZIG")} cumulative, less confirmed prior QPDs and WHT prepayments ={" "}
                        <span className="font-medium text-ink">
                          {money(result.net_payable_usd, "USD")} / {money(result.net_payable_zig, "ZIG")}
                        </span>
                        .
                      </li>
                    </ol>
                  )}
                </Disclosure>
              </div>
            </div>
          )}

          {pane === "split" && (
            <div className="fade-in-up">
              <div className="mb-4">
                <h3 className="text-sm font-semibold text-ink">How the currency rules were applied</h3>
                <p className="mt-1 text-xs leading-relaxed text-ink-faint">
                  Compare the original sales mix with the currency basis used to assess taxable profit and calculate the QPD.
                </p>
              </div>
              <CurrencySplitBars
                rawUsd={result.usd_ratio}
                rawZig={result.zig_ratio}
                paymentUsd={result.payment_ratio_usd}
                paymentZig={result.payment_ratio_zig}
                capped={isCapped}
                ruleMode={ruleMode}
              />
            </div>
          )}

          {pane === "schedule" && (
            <div className="fade-in-up">
              <div className="mb-3">
                <h3 className="text-sm font-semibold text-ink">Quarterly payment schedule</h3>
                <p className="mt-1 text-xs leading-relaxed text-ink-faint">
                  {isNotice58
                    ? "Fixed quarterly USD charges under Public Notice 58 of 2026."
                    : "Each row shows the instalment share, return and payment dates, and its Income Tax plus AIDS Levy split."}
                </p>
              </div>
              <div className="mb-2 text-xs text-ink-faint">
                {isNotice58
                  ? `Public Notice 58 fixed quarterly USD schedule (${money(notice58PerQuarterUsd, "USD")} per QPD, no profit-based Income Tax or AIDS Levy split)`
                  : `Full-year projection, showing TaRMS Return due date, Payment due date, and ${
                      taxRatePct !== null && aidsRatePct !== null
                        ? `Income Tax (${fmtRatePct(taxRatePct)}) + AIDS Levy (${fmtRatePct(aidsRatePct)}) split`
                        : "Income Tax + AIDS Levy split"
                    }`}
              </div>
              <div className="space-y-2 sm:hidden">
                {scheduleRows.map((row) => {
                  const meta = STATUS_META[row.status];
                  return (
                    <article key={row.label} className="rounded-md border border-line bg-paper/50 p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-ink">{row.label} · {percent(row.percentage)}</p>
                          <p className="mt-0.5 text-[11px] text-ink-faint">
                            Return {row.returnDate} · Pay {row.date}
                          </p>
                        </div>
                        <span className={"text-xs font-semibold " + meta.className}>{meta.label}</span>
                      </div>
                      <div className={"mt-3 grid gap-3 " + (isNotice58 ? "grid-cols-1" : "grid-cols-2")}>
                        <div>
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint">
                            {isNotice58 ? "Fixed USD charge" : "USD due"}
                          </p>
                          <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-brass">{money(row.amountUsd, "USD")}</p>
                          {!isNotice58 && (
                            <p className="mt-0.5 text-[10px] tabular-nums text-ink-faint">
                              IT {money(row.incomeTaxUsd, "USD")} · Levy {money(row.aidsLevyUsd, "USD")}
                            </p>
                          )}
                        </div>
                        {!isNotice58 && (
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint">ZiG due</p>
                            <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-zig">{money(row.amountZig, "ZIG")}</p>
                            <p className="mt-0.5 text-[10px] tabular-nums text-ink-faint">
                              IT {money(row.incomeTaxZig, "ZIG")} · Levy {money(row.aidsLevyZig, "ZIG")}
                            </p>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
              <div className="hidden overflow-x-auto sm:block">
                <table className="w-full min-w-[600px] border-collapse text-sm">
                  <caption className="sr-only">
                    QPD instalment schedule for {taxYear}, including return dates, payment dates, amounts by currency and status.
                  </caption>
                  <thead>
                    <tr className="border-b border-ink/15 text-left text-xs text-ink-faint">
                      <th className="py-2 pr-3 font-medium">Qtr</th>
                      <th className="py-2 pr-3 font-medium">Return / Pay</th>
                      <th className="py-2 pr-3 font-medium">{isNotice58 ? "Share" : "Instalment"}</th>
                      <th className="py-2 pr-3 text-right font-medium">
                        {isNotice58 ? "Fixed USD" : "USD (IT + AL)"}
                      </th>
                      <th className="py-2 pr-3 text-right font-medium">
                        {isNotice58 ? "ZiG" : "ZiG (IT + AL)"}
                      </th>
                      <th className="py-2 pl-3 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scheduleRows.map((row) => {
                      const meta = STATUS_META[row.status];
                      return (
                        <tr key={row.label} className="border-b border-line last:border-b-0">
                          <td className="py-2.5 pr-3 align-top font-medium text-ink">{row.label}</td>
                          <td className="py-2.5 pr-3 align-top text-xs text-ink-faint">
                            <div className="text-ink-soft">Ret {row.returnDate}</div>
                            <div>Pay {row.date}</div>
                          </td>
                          <td className="py-2.5 pr-3 align-top">
                            <span className="mr-2 inline-block h-[5px] w-12 overflow-hidden rounded-full bg-line align-middle">
                              <span
                                className="block h-full bg-seal"
                                style={{ width: `${Math.min(100, row.percentage * 100)}%` }}
                              />
                            </span>
                            <span className="tabular-nums text-ink-faint">{percent(row.percentage)}</span>
                          </td>
                          <td className="py-2.5 pr-3 text-right align-top tabular-nums">
                            <div className="font-medium text-brass">{money(row.amountUsd, "USD")}</div>
                            {!isNotice58 && (
                              <div className="text-[11px] text-ink-faint">
                                {money(row.incomeTaxUsd, "USD")} + {money(row.aidsLevyUsd, "USD")}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 text-right align-top tabular-nums">
                            {isNotice58 ? (
                              <span className="text-ink-faint">{"\u2014"}</span>
                            ) : (
                              <>
                                <div className="font-medium text-zig">{money(row.amountZig, "ZIG")}</div>
                                <div className="text-[11px] text-ink-faint">
                                  {money(row.incomeTaxZig, "ZIG")} + {money(row.aidsLevyZig, "ZIG")}
                                </div>
                              </>
                            )}
                          </td>
                          <td className={`py-2.5 pl-3 align-top ${meta.className}`}>
                            <StatusIcon kind={meta.icon} /> <span className="align-middle">{meta.label}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {pane === "tarms" && (
            <div className="fade-in-up space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-[11px] font-semibold tracking-wide text-brass">
                    QPD preparation figures · {tarmsSheet.quarterLabel} {taxYear}
                  </div>
                  <p className="mt-1 text-xs text-ink-soft">{tarmsSheet.assessmentBasisLabel}</p>
                  <p className="mt-1 max-w-2xl text-xs leading-relaxed text-ink-faint">
                    Review these figures and transfer them to the applicable official ZIMRA QPD process yourself. This is not an official ZIMRA form, Twelve C does not submit or pay on your behalf, and recorded payments{hasSportsCredit ? " and Section 13C claims" : ""} are self-reported rather than ZIMRA-verified.
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-ink-faint">
                    Return due {tarmsSheet.returnDueDate} · Payment due {tarmsSheet.paymentDueDate}
                    {tarmsSheet.exchangeRate ? ` · Rate ${tarmsSheet.exchangeRate} ZiG/USD` : ""}
                    {resolvedRuleVersion ? ` · Rule v${resolvedRuleVersion}` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyValue("all", formatTarmsClipboardSummary(tarmsSheet))}
                  className="shrink-0 rounded border border-line bg-surface-2 px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-seal hover:bg-seal-soft"
                >
                  {copiedKey === "all" ? "Copied summary" : "Copy full summary"}
                </button>
              </div>

              <div className="space-y-2 sm:hidden">
                {tarmsSheet.rows.map((row) => {
                  const usdKey = `${row.id}:usd`;
                  const zigKey = `${row.id}:zig`;
                  return (
                    <div
                      key={row.id}
                      className={`rounded border p-3 ${
                        row.emphasis
                          ? "border-ink bg-surface-2/60"
                          : "border-line bg-paper/40"
                      }`}
                    >
                      <div className="flex items-baseline gap-2 text-sm">
                        <span className="font-mono text-[10px] font-semibold text-ink-faint">
                          {row.boxCode}
                        </span>
                        <span className={row.emphasis ? "font-semibold text-ink" : "text-ink-soft"}>
                          {row.label}
                        </span>
                      </div>
                      {row.hint && (
                        <div className="mt-1 text-[11px] text-ink-faint">{row.hint}</div>
                      )}
                      <div className="mt-2.5 grid grid-cols-1 gap-2">
                        <div className="flex items-center justify-between gap-2 rounded border border-line bg-surface px-2.5 py-1.5 font-mono text-xs tabular-nums">
                          <div className="min-w-0">
                            <span className="block text-[10px] text-ink-faint">USD</span>
                            <span className="block truncate font-semibold text-brass">
                              {money(row.usd, "USD")}
                            </span>
                          </div>
                          <button
                            type="button"
                            aria-label={`Copy ${row.label} USD`}
                            onClick={() => handleCopyValue(usdKey, row.usdCopyValue)}
                            className="shrink-0 rounded border border-line bg-paper px-1.5 py-0.5 text-[10px] font-semibold text-ink-faint transition hover:border-ink hover:text-ink"
                          >
                            {copiedKey === usdKey ? "Copied" : "Copy"}
                          </button>
                        </div>
                        {!tarmsSheet.isNotice58 && (
                          <div className="flex items-center justify-between gap-2 rounded border border-line bg-surface px-2.5 py-1.5 font-mono text-xs tabular-nums">
                            <div className="min-w-0">
                              <span className="block text-[10px] text-ink-faint">ZiG</span>
                              <span className="block truncate font-semibold text-zig">
                                {money(row.zig, "ZIG")}
                              </span>
                            </div>
                            <button
                              type="button"
                              aria-label={`Copy ${row.label} ZiG`}
                              onClick={() => handleCopyValue(zigKey, row.zigCopyValue)}
                              className="shrink-0 rounded border border-line bg-paper px-1.5 py-0.5 text-[10px] font-semibold text-ink-faint transition hover:border-ink hover:text-ink"
                            >
                              {copiedKey === zigKey ? "Copied" : "Copy"}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="hidden overflow-x-auto sm:block">
                <table className="w-full min-w-[520px] border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-ink/15 text-left text-xs text-ink-faint">
                      <th className="py-2 pr-3 font-medium">TaRMS field</th>
                      <th className="py-2 pr-3 text-right font-medium">USD box</th>
                      {!tarmsSheet.isNotice58 && (
                        <th className="py-2 pl-2 text-right font-medium">ZiG box</th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {tarmsSheet.rows.map((row) => {
                      const usdKey = `${row.id}:usd`;
                      const zigKey = `${row.id}:zig`;
                      return (
                        <tr
                          key={row.id}
                          className={
                            row.emphasis
                              ? "border-y-2 border-ink bg-surface-2/50"
                              : "border-b border-line last:border-b-0"
                          }
                        >
                          <td className="py-2.5 pr-3 align-top">
                            <div className="flex items-baseline gap-2">
                              <span className="font-mono text-[10px] font-semibold text-ink-faint">
                                {row.boxCode}
                              </span>
                              <span className={row.emphasis ? "font-semibold text-ink" : "text-ink-soft"}>
                                {row.label}
                              </span>
                            </div>
                            {row.hint && (
                              <div className="mt-0.5 text-[11px] text-ink-faint">{row.hint}</div>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 text-right align-top font-mono tabular-nums">
                            <div className="flex items-center justify-end gap-2">
                              <span className={`whitespace-nowrap ${row.emphasis ? "font-semibold text-brass" : "text-brass"}`}>
                                {money(row.usd, "USD")}
                              </span>
                              <button
                                type="button"
                                aria-label={`Copy ${row.label} USD`}
                                onClick={() => handleCopyValue(usdKey, row.usdCopyValue)}
                                className="rounded border border-line bg-paper px-1.5 py-0.5 text-[10px] font-semibold text-ink-faint transition hover:border-ink hover:text-ink"
                              >
                                {copiedKey === usdKey ? "Copied" : "Copy"}
                              </button>
                            </div>
                          </td>
                          {!tarmsSheet.isNotice58 && (
                            <td className="py-2.5 pl-2 text-right align-top font-mono tabular-nums">
                              <div className="flex items-center justify-end gap-2">
                                <span className={`whitespace-nowrap ${row.emphasis ? "font-semibold text-zig" : "text-zig"}`}>
                                  {money(row.zig, "ZIG")}
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Copy ${row.label} ZiG`}
                                  onClick={() => handleCopyValue(zigKey, row.zigCopyValue)}
                                  className="rounded border border-line bg-paper px-1.5 py-0.5 text-[10px] font-semibold text-ink-faint transition hover:border-ink hover:text-ink"
                                >
                                  {copiedKey === zigKey ? "Copied" : "Copy"}
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="rounded border border-line bg-paper/60 px-3 py-2.5">
                <div className="font-mono text-[10px] font-semibold tracking-wide text-ink-faint">
                  PRE-FILING CHECKLIST
                </div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs leading-relaxed text-ink-soft">
                  {tarmsSheet.checklist.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                <p className="mt-2 border-t border-line pt-2 text-[11px] text-ink-faint">
                  Twelve C is an independent working-paper preparation tool and is not affiliated with ZIMRA or the TaRMS portal.
                </p>
              </div>
            </div>
          )}
      </div>

      <footer
        aria-label={`${activePaneMeta.code} workpaper rule and version details`}
        className="border-t border-line bg-paper/55 px-4 py-2.5 sm:px-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 font-mono text-[10px] text-ink-faint">
          <span>
            <strong className="font-semibold text-ink-soft">
              {activePaneMeta.code} · {activePaneMeta.label}
            </strong>
            {" · "}Tax year {taxYear}
            {" · "}Rule v{resolvedRuleVersion}
            {" · "}{ruleBasisShort}
            {exchangeRate && !isNotice58 ? ` · 1 USD = ${exchangeRate} ZiG` : ""}
            {exchangeRate && !isNotice58 && input?.exchange_rate_origin === "retrieved"
              ? " (Retrieved)"
              : exchangeRate && !isNotice58 && (input?.exchange_rate_source?.trim() || input?.exchange_rate_date?.trim())
                ? " (User-entered)"
                : ""}
          </span>
          <span>
            {statutoryRef} · Self-reported, not ZIMRA-verified
          </span>
        </div>
      </footer>
    </div>
  );
}