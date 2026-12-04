"use client";

import { money, percent } from "@/lib/format";
import { LiveQpdPreviewResult } from "@/lib/qpdPreview";
import { Card, Eyebrow } from "@/components/ui";

export function LiveQpdPreview({
  preview,
  usdSales,
  zigSales,
  totalDeductionsUsd,
  totalDeductionsZig,
  exchangeRate,
  taxYear,
  quarter,
  compact = false,
}: {
  preview: LiveQpdPreviewResult;
  usdSales: number;
  zigSales: number;
  totalDeductionsUsd: number;
  totalDeductionsZig: number;
  exchangeRate?: number | null;
  taxYear: number;
  quarter: number;
  compact?: boolean;
}) {
  if (!preview.ok) {
    return (
      <Card letterhead className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <Eyebrow>Live estimate</Eyebrow>
          <span className="font-mono text-xs text-ink-faint">
            QPD{quarter} &middot; {taxYear}
          </span>
        </div>
        <p className="text-sm text-ink-soft">{preview.reason}</p>
      </Card>
    );
  }

  const {
    result,
    ruleMode,
    quarterPercentage,
    effectiveTaxRatePct,
    previousPaidUsd,
    previousPaidZig,
    unconfirmedPriorQuarters,
  } = preview;
  const otherAppliedUsd = result.other_credits_applied_usd ?? 0;
  const otherAppliedZig = result.other_credits_applied_zig ?? 0;
  const sportsAppliedUsd = result.sports_credit_applied_usd ?? 0;
  const sportsAppliedZig = result.sports_credit_applied_zig ?? 0;
  const sportsCarryUsd = result.sports_credit_carried_forward_usd ?? 0;
  const sportsCarryZig = result.sports_credit_carried_forward_zig ?? 0;
  const sportsLossUsd = result.sports_credit_added_to_assessed_loss_usd ?? 0;
  const sportsLossZig = result.sports_credit_added_to_assessed_loss_zig ?? 0;
  const whtUsd = result.withholding_total_usd ?? 0;
  const whtZig = result.withholding_total_zig ?? 0;
  const excessTransferred = result.fifty_fifty_excess_usd_transferred ?? 0;
  const hasSportsCredit =
    sportsAppliedUsd + sportsAppliedZig + sportsCarryUsd + sportsCarryZig + sportsLossUsd + sportsLossZig > 0;

  if (ruleMode === "notice58_fixed_quarterly") {
    const perQuarter = result.schedule[0]?.usd ?? result.net_payable_usd;
    return (
      <Card letterhead className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <Eyebrow>Public Notice 58 · fixed QPD</Eyebrow>
          <span className="font-mono text-xs text-ink-faint">QPD{result.quarter} · {taxYear}</span>
        </div>
        <div className="rounded-md border border-line bg-surface-2/70 p-4">
          <span className="block text-xs font-medium text-ink-faint">Net fixed amount due</span>
          <div className="mt-2 font-mono text-2xl font-semibold text-usd">{money(result.net_payable_usd, "USD")}</div>
          <p className="mt-1 text-xs text-ink-faint">Fixed amount at each QPD: {money(perQuarter, "USD")}</p>
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-ink-faint">Cumulative fixed obligations through QPD{result.quarter}</span>
          <span className="font-mono text-ink">{money(result.cumulative_due_usd, "USD")}</span>
        </div>
        {(previousPaidUsd > 0 || previousPaidZig > 0) && (
          <div className="flex items-center justify-between text-xs">
            <span className="text-ink-faint">Confirmed prior payments</span>
            <span className="font-mono text-ink">{money(previousPaidUsd, "USD")}</span>
          </div>
        )}
        <p className="text-xs leading-relaxed text-ink-faint">
          This is a fixed provisional-tax amount payable at each QPD for the selected unregistered-trader category. It is not calculated from estimated profit or the standard 10% / 25% / 30% / 35% instalment percentages. Eligibility depends on registration status on the relevant QPD due date.
        </p>
      </Card>
    );
  }

  if (compact) {
    return (
      <Card className="border-seal/40">
        <div className="flex items-center justify-between gap-3 border-b border-line pb-3">
          <div>
            <Eyebrow>Estimated QPD{result.quarter} due</Eyebrow>
            <p className="mt-0.5 text-xs text-ink-faint">
              {result.return_due_date ? `Ret ${result.return_due_date} · ` : ""}
              Pay {result.due_date} &middot; {percent(quarterPercentage)} inst. ({percent(result.cumulative_percentage)} cum.)
            </p>
            {exchangeRate ? (
              <p className="mt-0.5 font-mono text-[11px] text-ink-faint">Rate: 1 USD = {exchangeRate} ZiG</p>
            ) : null}
          </div>
          <div className="text-right font-mono tabular-nums">
            <div className="text-base font-semibold text-usd">{money(result.net_payable_usd, "USD")}</div>
            <div className="text-sm font-medium text-zig">{money(result.net_payable_zig, "ZIG")}</div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-faint">
          <span>
            Taxable profit: {money(result.taxable_profit_usd, "USD")} / {money(result.taxable_profit_zig, "ZIG")}
          </span>
          <span>Effective tax {effectiveTaxRatePct.toFixed(2)}%</span>
        </div>
        {hasSportsCredit && (
          <p className="mt-2 text-xs text-ink-faint">
            Section 13C applied: {money(sportsAppliedUsd, "USD")} / {money(sportsAppliedZig, "ZIG")} &middot; Requires supporting evidence review
          </p>
        )}
      </Card>
    );
  }

  return (
    <Card letterhead className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <Eyebrow>Live estimate</Eyebrow>
        <span className="whitespace-nowrap font-mono text-[11px] text-ink-faint tabular-nums">
          QPD{result.quarter} &middot;{" "}
          {result.return_due_date ? `Ret ${result.return_due_date.slice(0, 6)} / ` : ""}
          Pay {result.due_date.slice(0, 6)}
        </span>
      </div>

      {exchangeRate ? (
        <div className="flex items-center justify-between rounded border border-line bg-paper px-3 py-1.5 font-mono text-[11px] text-ink-soft">
          <span>Active exchange rate</span>
          <span className="font-semibold text-ink">1 USD = {exchangeRate} ZiG</span>
        </div>
      ) : null}

      <div className="rounded-md border border-line bg-surface-2/70 p-4">
        <span className="block text-xs font-medium text-ink-faint">
          Estimated net payable ({percent(quarterPercentage)} QPD{result.quarter} · {percent(result.cumulative_percentage)} cum.)
        </span>
        <div className="mt-2 space-y-1 font-mono tabular-nums">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs text-ink-faint">USD</span>
            <span className="text-2xl font-semibold text-usd">{money(result.net_payable_usd, "USD")}</span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs text-ink-faint">ZiG</span>
            <span className="text-lg font-semibold text-zig">{money(result.net_payable_zig, "ZIG")}</span>
          </div>
        </div>
      </div>

      <div className="divide-y divide-line text-xs">
        <div className="flex items-start justify-between gap-3 py-2">
          <span className="text-ink-faint">Sales entered</span>
          <span className="flex flex-col items-end font-mono tabular-nums text-ink">
            <span className="whitespace-nowrap">{money(usdSales, "USD")}</span>
            <span className="whitespace-nowrap text-ink-soft">{money(zigSales, "ZIG")}</span>
          </span>
        </div>
        <div className="flex items-start justify-between gap-3 py-2">
          <span className="text-ink-faint">Deductions entered</span>
          <span className="flex flex-col items-end font-mono tabular-nums text-ink">
            <span className="whitespace-nowrap">{money(totalDeductionsUsd, "USD")}</span>
            <span className="whitespace-nowrap text-ink-soft">{money(totalDeductionsZig, "ZIG")}</span>
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-3 py-2">
          <span className="text-ink-faint">Assessment split</span>
          <span className="whitespace-nowrap text-right font-mono tabular-nums text-ink">
            {Math.round(result.payment_ratio_usd * 100)}% USD / {Math.round(result.payment_ratio_zig * 100)}% ZiG
          </span>
        </div>
        {ruleMode === "50_50_basis" && excessTransferred > 0 && (
          <div className="py-2 text-[11px] leading-snug text-ink-soft">
            50:50 rule transferred <span className="font-mono font-semibold text-ink">{money(excessTransferred, "USD")}</span> of USD sales to ZiG
            {exchangeRate ? ` (${money(excessTransferred * exchangeRate, "ZIG")} at ${exchangeRate})` : ""}.
          </div>
        )}
        <div className="flex items-start justify-between gap-3 py-2">
          <span className="text-ink-faint">Taxable profit</span>
          <span className="flex flex-col items-end font-mono tabular-nums text-ink">
            <span className="whitespace-nowrap">{money(result.taxable_profit_usd, "USD")}</span>
            <span className="whitespace-nowrap text-ink-soft">{money(result.taxable_profit_zig, "ZIG")}</span>
          </span>
        </div>
        {(otherAppliedUsd > 0 || otherAppliedZig > 0) && (
          <div className="flex items-start justify-between gap-3 py-2">
            <span className="text-ink-faint">Tax credits &amp; DTR (pre-levy)</span>
            <span className="flex flex-col items-end font-mono tabular-nums text-ink">
              <span>-{money(otherAppliedUsd, "USD")}</span>
              <span className="text-ink-soft">-{money(otherAppliedZig, "ZIG")}</span>
            </span>
          </div>
        )}
        {(sportsAppliedUsd > 0 || sportsAppliedZig > 0) && (
          <div className="flex items-start justify-between gap-3 py-2">
            <span className="text-ink-faint">Section 13C applied (pre-levy)</span>
            <span className="flex flex-col items-end font-mono tabular-nums text-ink">
              <span>-{money(sportsAppliedUsd, "USD")}</span>
              <span className="text-ink-soft">-{money(sportsAppliedZig, "ZIG")}</span>
            </span>
          </div>
        )}
        <div className="flex items-start justify-between gap-3 py-2">
          <span className="text-ink-faint">
            Annual tax ({effectiveTaxRatePct.toFixed(2)}%
            {otherAppliedUsd + otherAppliedZig + sportsAppliedUsd + sportsAppliedZig > 0 ? ", after credits" : ""})
          </span>
          <span className="flex flex-col items-end font-mono tabular-nums text-ink">
            <span className="whitespace-nowrap">{money(result.total_tax_usd, "USD")}</span>
            <span className="whitespace-nowrap text-ink-soft">{money(result.total_tax_zig, "ZIG")}</span>
          </span>
        </div>
        {hasSportsCredit && (sportsCarryUsd > 0 || sportsCarryZig > 0 || sportsLossUsd > 0 || sportsLossZig > 0) && (
          <>
            {(sportsCarryUsd > 0 || sportsCarryZig > 0) && (
              <div className="flex items-start justify-between gap-3 py-2">
                <span className="text-ink-faint">Section 13C carry forward</span>
                <span className="flex flex-col items-end font-mono tabular-nums text-ink">
                  <span>{money(sportsCarryUsd, "USD")}</span>
                  <span className="text-ink-soft">{money(sportsCarryZig, "ZIG")}</span>
                </span>
              </div>
            )}
            {(sportsLossUsd > 0 || sportsLossZig > 0) && (
              <div className="flex items-start justify-between gap-3 py-2">
                <span className="text-ink-faint">13C added to assessed loss</span>
                <span className="flex flex-col items-end font-mono tabular-nums text-ink">
                  <span>{money(sportsLossUsd, "USD")}</span>
                  <span className="text-ink-soft">{money(sportsLossZig, "ZIG")}</span>
                </span>
              </div>
            )}
          </>
        )}
        <div className="flex items-start justify-between gap-3 py-2">
          <span className="text-ink-faint">{percent(result.cumulative_percentage)} cumulative target</span>
          <span className="flex flex-col items-end font-mono tabular-nums text-ink">
            <span className="whitespace-nowrap">{money(result.cumulative_due_usd, "USD")}</span>
            <span className="whitespace-nowrap text-ink-soft">{money(result.cumulative_due_zig, "ZIG")}</span>
          </span>
        </div>
        {(quarter > 1 || previousPaidUsd > 0 || previousPaidZig > 0) && (
          <div className="flex items-start justify-between gap-3 py-2">
            <span className="text-ink-faint">Confirmed prior paid</span>
            <span className="flex flex-col items-end font-mono tabular-nums text-usd">
              <span className="whitespace-nowrap">-{money(previousPaidUsd, "USD")}</span>
              <span className="whitespace-nowrap">-{money(previousPaidZig, "ZIG")}</span>
            </span>
          </div>
        )}
        {(whtUsd > 0 || whtZig > 0) && (
          <div className="flex items-start justify-between gap-3 py-2">
            <span className="text-ink-faint">WHT prepayments</span>
            <span className="flex flex-col items-end font-mono tabular-nums text-usd">
              <span className="whitespace-nowrap">-{money(whtUsd, "USD")}</span>
              <span className="whitespace-nowrap">-{money(whtZig, "ZIG")}</span>
            </span>
          </div>
        )}
      </div>

      {hasSportsCredit && (
        <p className="rounded border border-zig/40 bg-zig-soft px-2.5 py-1.5 text-[11px] font-medium text-ink">
          Section 13C claim requires supporting evidence review before filing.
        </p>
      )}

      <p className="text-xs leading-relaxed text-ink-faint">
        {ruleMode === "50_50_basis"
          ? "Public Notices 17, 36 & 58 of 2026 (Par. 1A): USD sales exceed 50%, so taxable base (after pre-split assessed losses b/f) is assessed 50% USD / 50% ZiG."
          : ruleMode === "currency_of_trade"
            ? "Public Notices 17, 36 & 58 of 2026 (Par. 1B): USD sales are 50% or less, so USD and ZiG are assessed independently in their Currency of Trade."
            : "Zero income entered: deductions remain separated in their original currency without forced splitting."}
      </p>

      {unconfirmedPriorQuarters.length > 0 && (
        <div className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
          QPD{unconfirmedPriorQuarters.join(", QPD")} not yet confirmed as paid — prior paid total excludes unconfirmed quarters.
        </div>
      )}
    </Card>
  );
}
