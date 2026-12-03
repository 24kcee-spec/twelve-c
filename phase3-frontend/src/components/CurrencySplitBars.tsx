"use client";

import { useEffect, useState } from "react";
import { percent } from "@/lib/format";
import { QpdRuleMode } from "@/lib/types";

function Bar({ usdPct, zigPct, mounted }: { usdPct: number; zigPct: number; mounted: boolean }) {
  return (
    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-line">
      <div
        className="h-full bg-brass"
        style={{
          width: mounted ? `${usdPct * 100}%` : "0%",
          transition: "width 700ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      />
      <div
        className="h-full bg-zig"
        style={{
          width: mounted ? `${zigPct * 100}%` : "0%",
          transition: "width 700ms cubic-bezier(0.22, 1, 0.36, 1) 60ms",
        }}
      />
    </div>
  );
}

export function CurrencySplitBars({
  rawUsd,
  rawZig,
  paymentUsd,
  paymentZig,
  capped,
  ruleMode,
}: {
  rawUsd: number;
  rawZig: number;
  paymentUsd: number;
  paymentZig: number;
  capped: boolean;
  ruleMode?: QpdRuleMode;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setMounted(true), 30);
    return () => clearTimeout(t);
  }, []);

  const mode = ruleMode ?? (capped ? "50_50_basis" : rawUsd === 0 && rawZig === 0 ? "zero_income" : "currency_of_trade");

  return (
    <div className="space-y-5">
      <div>
        <div className="mb-1.5 flex items-center justify-between text-sm">
          <span className="text-ink-soft">Raw trade split</span>
          <span className="tabular-nums text-ink-faint">
            {percent(rawUsd, 1)} USD &middot; {percent(rawZig, 1)} ZiG
          </span>
        </div>
        <Bar usdPct={rawUsd} zigPct={rawZig} mounted={mounted} />
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between text-sm">
          <span className="flex items-center gap-2 text-ink-soft">
            <span className="font-semibold text-ink">Payment split</span>
            {mode === "notice58_fixed_quarterly" ? (
              <span className="rounded-full bg-seal-soft px-2 py-0.5 text-[10.5px] font-semibold text-seal">
                Notice 58 · Fixed USD
              </span>
            ) : mode === "50_50_basis" ? (
              <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[10.5px] font-semibold text-danger">
                Par. 1A · 50:50 basis
              </span>
            ) : mode === "currency_of_trade" ? (
              <span className="rounded-full bg-usd-soft px-2 py-0.5 text-[10.5px] font-semibold text-usd">
                Par. 1B · Currency of trade
              </span>
            ) : (
              <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10.5px] font-semibold text-ink-soft">
                Zero income
              </span>
            )}
          </span>
          <span className="tabular-nums text-ink-faint">
            {percent(paymentUsd, 1)} USD &middot; {percent(paymentZig, 1)} ZiG
          </span>
        </div>
        <Bar usdPct={paymentUsd} zigPct={paymentZig} mounted={mounted} />
      </div>

      {mode === "notice58_fixed_quarterly" && (
        <p className="border-l-2 border-ink/15 pl-3 text-xs italic text-ink-faint">
          ZIMRA Public Notice 58 of 2026: fixed quarterly provisional tax payable in USD for this unregistered trader
          category; not split from estimated profit.
        </p>
      )}
      {mode === "50_50_basis" && (
        <p className="border-l-2 border-ink/15 pl-3 text-xs italic text-ink-faint">
          ZIMRA Public Notices 17, 36 &amp; 58 of 2026 (Par. 1A): USD turnover exceeds 50% ({percent(rawUsd, 1)}),
          so pre-split taxable income (after any prior-year assessed losses b/f) is assessed on an even 50/50
          USD and ZiG basis.
        </p>
      )}
      {mode === "currency_of_trade" && (
        <p className="border-l-2 border-ink/15 pl-3 text-xs italic text-ink-faint">
          ZIMRA Public Notices 17, 36 &amp; 58 of 2026 (Par. 1B): USD turnover is 50% or less ({percent(rawUsd, 1)}),
          so USD and ZiG profits and deductions are assessed independently in their Currency of Trade with no
          cross-currency expense pooling.
        </p>
      )}
    </div>
  );
}