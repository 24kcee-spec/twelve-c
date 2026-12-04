"use client";

import { ReactNode, useEffect, useRef, useState } from "react";
import { InstalmentStatus } from "@/components/QuarterWheel";
import { CurrencySplitBars } from "@/components/CurrencySplitBars";
import { Disclosure } from "@/components/ui";
import { money, percent } from "@/lib/format";
import { useCountUp } from "@/lib/useCountUp";
import { QpdResultJson, QpdStoredInput } from "@/lib/types";
import { getConfirmedPaidAmounts, QUARTER_DATES, startOfDay } from "@/lib/qpdStatus";
import { buildTarmsFilingSheet, formatTarmsClipboardSummary } from "@/lib/tarmsExport";

const RETURN_DATES = ["20 Mar", "20 Jun", "20 Sep", "15 Dec"];
const DATES = ["25 Mar", "25 Jun", "25 Sep", "20 Dec"];

/** The schedule's other three rows are a flat-share, full-year PROJECTION,
 *  not a record of what those quarters actually were (see the "Schedule"
 *  pane below, and the module docstring in zimra_qpd/calculator.py).
 *  Only the row matching this calculation's own `quarter` has real
 *  actual-payment data behind it, so only that row ever gets a genuine
 *  paid/overdue/due verdict - the rest get a neutral "Projected" label. */
type ScheduleRowStatus = InstalmentStatus | "projected";

/** A dense two-currency ledger row. Border-bottom hairlines separate rows;
 *  `strong` marks subtotal/total rows with a real double-rule treatment. */
function Row({
  label,
  usd,
  zig,
  strong = false,
  muted = false,
}: {
  label: string;
  usd: number;
  zig: number | null;
  strong?: boolean;
  muted?: boolean;
}) {
  const usdAnim = useCountUp(usd);
  const zigAnim = useCountUp(zig ?? 0);
  return (
    <div
      className={`flex items-center justify-between py-2.5 text-sm ${
        strong ? "border-y-2 border-ink" : "border-b border-line"
      }`}
    >
      <span className={`pr-2 ${muted ? "text-ink-faint" : strong ? "font-semibold text-ink" : "text-ink-soft"}`}>
        {label}
      </span>
      <div className="flex shrink-0 gap-3 font-mono tabular-nums sm:gap-6">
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
  /** Rendered inline right beneath the net-payable header so users can
   *  immediately write down what they actually paid for this quarter. */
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

  // Only THIS calculation's own quarter has real, actual-payment-backed
  // status - see the ScheduleRowStatus comment above.
  const currentQuarterIdx = result.quarter - 1;
  const currentMeta = QUARTER_DATES[currentQuarterIdx] ?? QUARTER_DATES[0];
  const currentDueDate = new Date(taxYear, currentMeta.month, currentMeta.day);
  const { usd: paidUsd, zig: paidZig, confirmed } = getConfirmedPaidAmounts({
    actual_usd_paid: actualUsdPaid ?? null,
    actual_zig_paid: actualZigPaid ?? null,
    payment_confirmed_at: paymentConfirmedAt ?? null,
  });
  const currentBalanceUsd = Math.max(0, result.net_payable_usd - paidUsd);
  const currentBalanceZig = Math.max(0, result.net_payable_zig - paidZig);
  const noTaxDue = result.net_payable_usd <= 0.01 && result.net_payable_zig <= 0.01;
  const currentPaid = noTaxDue || (confirmed && currentBalanceUsd <= 0.01 && currentBalanceZig <= 0.01);
  const currentOverdue = !currentPaid && currentDueDate < today;

  let currentStatus: ScheduleRowStatus = "upcoming";
  if (currentPaid) currentStatus = "paid";
  else if (currentOverdue) currentStatus = "overdue";
  else currentStatus = "active";

  const isCapped = result.payment_ratio_usd === 0.5 && result.usd_ratio !== 0.5;
  const ruleMode =
    result.rule_mode ??
    (result.usd_ratio === 0 && result.zig_ratio === 0
      ? "zero_income"
      : result.usd_ratio > 0.5
        ? "50_50_basis"
        : "currency_of_trade");
  const isNotice58 = ruleMode === "notice58_fixed_quarterly";
  const sportsAppliedUsd = result.sports_credit_applied_usd ?? 0;
  const sportsAppliedZig = result.sports_credit_applied_zig ?? 0;
  const hasSportsApplied = sportsAppliedUsd > 0 || sportsAppliedZig > 0;
  const grossItUsd = Math.round((result.tax_payable_usd + sportsAppliedUsd) * 100) / 100;
  const grossItZig = Math.round((result.tax_payable_zig + sportsAppliedZig) * 100) / 100;
  const hasSportsCredit =
    hasSportsApplied ||
    (result.sports_credit_carried_forward_usd ?? 0) > 0 ||
    (result.sports_credit_carried_forward_zig ?? 0) > 0 ||
    (result.sports_credit_added_to_assessed_loss_usd ?? 0) > 0 ||
    (result.sports_credit_added_to_assessed_loss_zig ?? 0) > 0;

  const whtUsd = input?.withholding_credits_usd ?? 0;
  const whtZig = input?.withholding_credits_zig ?? 0;

  // Effective rates, derived from actual figures (gross of Section 13C) or
  // stored input_json — stays accurate across 0%/15%/17.5%/20%/25% regimes.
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

  const panes: { id: PaneId; code: string; label: string }[] = [
    { id: "breakdown", code: "W1", label: "Breakdown" },
    { id: "split", code: "W2", label: "Currency split" },
    { id: "schedule", code: "W3", label: "Schedule" },
    { id: "tarms", code: "W4", label: "TaRMS portal" },
  ];

  return (
    <div className="border border-ink/15 bg-surface">
      {/* Stat header - the "net payable" figures, plus confirmed paid status */}
      <div className="grid grid-cols-2 divide-x divide-line border-b border-ink/15 sm:grid-cols-3">
        <div className="px-4 py-3 sm:px-5 sm:py-4">
          <div className="text-xs text-ink-faint">Net payable, USD</div>
          <div className="mt-1 font-display text-2xl font-medium tabular-nums text-brass">
            {money(result.net_payable_usd, "USD")}
          </div>
          <div className="mt-1 font-mono text-[11px] tabular-nums text-ink-faint">
            Paid: {money(paidUsd, "USD")}
            {!confirmed ? (
              <span className="text-danger"> &middot; unpaid</span>
            ) : currentBalanceUsd > 0.005 ? (
              <span className="text-danger"> &middot; {money(currentBalanceUsd, "USD")} owing</span>
            ) : (
              <span className="text-seal"> &middot; settled</span>
            )}
          </div>
        </div>
        <div className="px-4 py-3 sm:px-5 sm:py-4">
          <div className="text-xs text-ink-faint">Net payable, ZiG</div>
          <div className="mt-1 font-display text-2xl font-medium tabular-nums text-zig">
            {isNotice58 ? "\u2014" : money(result.net_payable_zig, "ZIG")}
          </div>
          <div className="mt-1 font-mono text-[11px] tabular-nums text-ink-faint">
            {isNotice58 ? (
              <span>USD-only fixed regime</span>
            ) : (
              <>
                Paid: {money(paidZig, "ZIG")}
                {!confirmed ? (
                  <span className="text-danger"> &middot; unpaid</span>
                ) : currentBalanceZig > 0.005 ? (
                  <span className="text-danger"> &middot; {money(currentBalanceZig, "ZIG")} owing</span>
                ) : (
                  <span className="text-seal"> &middot; settled</span>
                )}
              </>
            )}
          </div>
        </div>
        <div className="col-span-2 border-t border-ink/15 px-4 py-3 sm:col-span-1 sm:border-l sm:border-t-0 sm:px-5 sm:py-4">
          <div className="text-xs text-ink-faint">
            {isNotice58 ? "Public Notice 58 fixed" : "Cumulative target reached"}
          </div>
          <div className="mt-1 font-display text-2xl font-medium tabular-nums text-ink">
            {isNotice58 ? `${result.quarter} of 4 QPDs` : percent(result.cumulative_percentage)}
          </div>
          <div className="mt-2 h-[3px] overflow-hidden rounded-full bg-line">
            <div
              className="h-full bg-ink"
              style={{
                width: `${Math.min(100, isNotice58 ? result.quarter * 25 : result.cumulative_percentage * 100)}%`,
              }}
            />
          </div>
        </div>
      </div>

      {/* Inline payment input directly visible without opening a sub-tab */}
      {paymentsSlot}

      {/* Working-paper folio: W1-W4 index instead of pill tabs. */}
      <div className="flex flex-col sm:flex-row">
        <div className="grid shrink-0 grid-cols-2 gap-px border-b border-ink/15 bg-ink/15 sm:flex sm:w-44 sm:flex-col sm:gap-0 sm:divide-y sm:divide-ink/15 sm:border-b-0 sm:border-r sm:bg-transparent">
          {panes.map((pn) => (
            <button
              key={pn.id}
              type="button"
              onClick={() => setPane(pn.id)}
              className={`flex flex-1 items-baseline gap-2 px-4 py-3 text-left text-sm font-medium transition duration-150 sm:flex-none sm:border-l-2 ${
                pane === pn.id
                  ? "bg-surface-2 text-ink sm:border-l-brass"
                  : "bg-surface text-ink-faint hover:text-ink-soft sm:border-l-transparent sm:bg-transparent"
              }`}
            >
              <span className="font-mono text-[11px] text-ink-faint">{pn.code}</span>
              <span className="truncate">{pn.label}</span>
            </button>
          ))}
        </div>

        <div className="min-w-0 flex-1 p-4 sm:p-5">
          {pane === "breakdown" && (
            <div className="fade-in-up">
              <div className="mb-1 flex items-center justify-between text-xs text-ink-faint">
                <span>Line item</span>
                <div className="flex shrink-0 gap-3 sm:gap-6">
                  <span className="w-20 text-right sm:w-24">USD</span>
                  <span className="w-28 text-right sm:w-36">{isNotice58 ? "ZiG (n/a)" : "ZiG"}</span>
                </div>
              </div>
              {isNotice58 ? (
                <div>
                  <SectionLabel>Public Notice 58 fixed assessment</SectionLabel>
                  <Row label="Fixed quarterly charge" usd={notice58PerQuarterUsd} zig={null} />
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
                  <SectionLabel>Income</SectionLabel>
                  <Row label="Adjusted income" usd={result.adjusted_income_usd} zig={result.adjusted_income_zig} />
                  <SectionLabel>Deductions</SectionLabel>
                  <Row
                    label="Adjusted deductions"
                    usd={result.adjusted_deductions_usd}
                    zig={result.adjusted_deductions_zig}
                    muted
                  />
                  <SectionLabel>Computation</SectionLabel>
                  <Row label="Taxable profit" usd={result.taxable_profit_usd} zig={result.taxable_profit_zig} strong />
                  {hasSportsApplied && (
                    <>
                      <Row
                        label={
                          taxRatePct !== null
                            ? `Gross income tax (${fmtRatePct(taxRatePct)})`
                            : "Gross income tax"
                        }
                        usd={grossItUsd}
                        zig={grossItZig}
                        muted
                      />
                      <Row
                        label="Less Section 13C credit applied"
                        usd={sportsAppliedUsd}
                        zig={sportsAppliedZig}
                        muted
                      />
                    </>
                  )}
                  <Row
                    label={hasSportsApplied ? "Net tax payable (after 13C)" : "Tax payable"}
                    usd={result.tax_payable_usd}
                    zig={result.tax_payable_zig}
                    muted
                  />
                  <Row label="AIDS levy" usd={result.aids_levy_usd} zig={result.aids_levy_zig} muted />
                  {hasSportsCredit &&
                    ((result.sports_credit_carried_forward_usd ?? 0) > 0 ||
                      (result.sports_credit_carried_forward_zig ?? 0) > 0) && (
                      <Row
                        label="Section 13C excess credit c/f"
                        usd={result.sports_credit_carried_forward_usd ?? 0}
                        zig={result.sports_credit_carried_forward_zig ?? 0}
                        muted
                      />
                    )}
                  {hasSportsCredit &&
                    ((result.sports_credit_added_to_assessed_loss_usd ?? 0) > 0 ||
                      (result.sports_credit_added_to_assessed_loss_zig ?? 0) > 0) && (
                      <Row
                        label="Section 13C added to assessed loss"
                        usd={result.sports_credit_added_to_assessed_loss_usd ?? 0}
                        zig={result.sports_credit_added_to_assessed_loss_zig ?? 0}
                        muted
                      />
                    )}
                  <Row label="Total tax due (annual)" usd={result.total_tax_usd} zig={result.total_tax_zig} strong />
                  <SectionLabel>Instalment reconciliation</SectionLabel>
                  <Row
                    label={`Cumulative target (${percent(result.cumulative_percentage)})`}
                    usd={result.cumulative_due_usd}
                    zig={result.cumulative_due_zig}
                  />
                  <Row
                    label="Less confirmed prior paid"
                    usd={result.previous_paid_usd}
                    zig={result.previous_paid_zig}
                    muted
                  />
                  {(whtUsd > 0 || whtZig > 0) && (
                    <Row
                      label="Less withholding tax credits"
                      usd={whtUsd}
                      zig={whtZig}
                      muted
                    />
                  )}
                  <Row label="Net payable now" usd={result.net_payable_usd} zig={result.net_payable_zig} strong />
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
                        Net payable now = cumulative due − {money(result.previous_paid_usd, "USD")} already paid in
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
                      Sales split {percent(result.usd_ratio)} USD / {percent(result.zig_ratio)} ZiG.{" "}
                      {ruleMode === "50_50_basis"
                        ? "Under ZIMRA Public Notices 17, 36 & 58 of 2026 (Par. 1A), because USD sales exceed 50%, pre-split taxable income (after any prior-year assessed losses b/f) is assessed on an even 50/50 USD and ZiG basis."
                        : ruleMode === "currency_of_trade"
                          ? "Under ZIMRA Public Notices 17, 36 & 58 of 2026 (Par. 1B), because USD sales are 50% or less, USD and ZiG revenues and allowable deductions stay in their independent Currency of Trade with no cross-currency expense pooling."
                          : "No taxable sales were entered, so deductions remain in their original currencies without forced splitting."}
                    </li>
                    <li>
                      Adjusted income = {money(result.adjusted_income_usd, "USD")} /{" "}
                      {money(result.adjusted_income_zig, "ZIG")}.
                    </li>
                    <li>
                      Adjusted deductions (after TaRMS add-backs for non-deductible depreciation,
                      entertainment, unapproved donations, and fines/penalties, plus allowable finance
                      costs and scrapping allowances) ={" "}
                      {money(result.adjusted_deductions_usd, "USD")} / {money(result.adjusted_deductions_zig, "ZIG")}.
                    </li>
                    <li>
                      Taxable profit (net of any assessed loss b/f) ={" "}
                      {money(result.taxable_profit_usd, "USD")} / {money(result.taxable_profit_zig, "ZIG")}.
                    </li>
                    <li>
                      Tax payable = taxable profit ×{" "}
                      {taxRatePct !== null ? `${taxRatePct.toFixed(2)}%` : "your business's tax rate"} ={" "}
                      {money(result.tax_payable_usd, "USD")} / {money(result.tax_payable_zig, "ZIG")}.
                    </li>
                    <li>
                      AIDS levy = tax payable ×{" "}
                      {aidsRatePct !== null ? `${aidsRatePct.toFixed(2)}%` : "the AIDS levy rate"} (levied on the
                      tax, not the income) = {money(result.aids_levy_usd, "USD")} / {money(result.aids_levy_zig, "ZIG")}.
                    </li>
                    <li>
                      Total tax due = tax payable + AIDS levy = {money(result.total_tax_usd, "USD")} /{" "}
                      {money(result.total_tax_zig, "ZIG")}.
                    </li>
                    <li>
                      By {result.quarter === 1 ? "Q1" : `Q${result.quarter}`}, ZIMRA&apos;s cumulative schedule
                      requires {percent(result.cumulative_percentage)} of that total to have been paid ={" "}
                      {money(result.cumulative_due_usd, "USD")} / {money(result.cumulative_due_zig, "ZIG")} due
                      cumulatively.
                    </li>
                    <li>
                      Net payable now = cumulative due &minus; {money(result.previous_paid_usd, "USD")} /{" "}
                      {money(result.previous_paid_zig, "ZIG")} confirmed prior paid
                      {(whtUsd > 0 || whtZig > 0) && (
                        <> &minus; {money(whtUsd, "USD")} / {money(whtZig, "ZIG")} withholding credits</>
                      )}{" "}
                      ={" "}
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
              <div className="mb-2 text-xs text-ink-faint">
                {isNotice58
                  ? `Public Notice 58 fixed quarterly USD schedule (${money(notice58PerQuarterUsd, "USD")} per QPD, no profit-based Income Tax or AIDS Levy split)`
                  : `Full-year projection, showing TaRMS Return due date, Payment due date, and ${
                      taxRatePct !== null && aidsRatePct !== null
                        ? `Income Tax (${fmtRatePct(taxRatePct)}) + AIDS Levy (${fmtRatePct(aidsRatePct)}) split`
                        : "Income Tax + AIDS Levy split"
                    }`}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[600px] border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-ink/15 text-left text-xs text-ink-faint">
                      <th className="py-2 pr-3 font-medium">Qtr</th>
                      <th className="py-2 pr-3 font-medium">Return / Pay</th>
                      <th className="py-2 pr-3 font-medium">{isNotice58 ? "Share" : "Cumulative"}</th>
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
                    ITF12C · {tarmsSheet.quarterLabel} {taxYear}
                  </div>
                  <p className="mt-1 text-xs text-ink-soft">{tarmsSheet.assessmentBasisLabel}</p>
                  <p className="mt-0.5 font-mono text-[11px] text-ink-faint">
                    Return due {tarmsSheet.returnDueDate} · Payment due {tarmsSheet.paymentDueDate}
                    {tarmsSheet.exchangeRate ? ` · Rate ${tarmsSheet.exchangeRate} ZiG/USD` : ""}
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
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}