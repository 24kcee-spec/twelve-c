"use client";

import { money } from "@/lib/format";

export interface RhythmSegment {
  label: string;
  date: string;
  percentage: number;
  amountUsd?: number;
  amountZig?: number;
}

const DEFAULT_SEGMENTS: RhythmSegment[] = [
  { label: "Q1", date: "25 Mar", percentage: 0.1 },
  { label: "Q2", date: "25 Jun", percentage: 0.25 },
  { label: "Q3", date: "25 Sep", percentage: 0.3 },
  { label: "Q4", date: "20 Dec", percentage: 0.35 },
];

const TINTS = ["bg-usd/25", "bg-usd/50", "bg-usd/75", "bg-usd"];
const TEXT_ON = ["text-ink", "text-ink", "text-surface", "text-surface"];

export function QuarterlyRhythm({
  segments = DEFAULT_SEGMENTS,
  currency = "USD",
  showAmounts = false,
  animate = true,
  activeIndex,
}: {
  segments?: RhythmSegment[];
  currency?: "USD" | "ZIG";
  showAmounts?: boolean;
  animate?: boolean;
  activeIndex?: number;
}) {
  return (
    <div className="w-full">
      <div className="grid grid-cols-2 overflow-hidden rounded-md border border-line sm:hidden">
        {segments.map((seg, i) => {
          const isActive = i === activeIndex;
          return (
            <div
              key={seg.label}
              className={`${TINTS[i % TINTS.length]} flex flex-col justify-center border-b border-r border-paper/40 px-3 py-2.5 [&:nth-child(2n)]:border-r-0 [&:nth-last-child(-n+2)]:border-b-0 ${
                isActive ? "ring-2 ring-inset ring-ink" : ""
              }`}
            >
              <span className={`font-mono text-[11px] uppercase tracking-wide ${TEXT_ON[i % TEXT_ON.length]} opacity-85`}>
                {seg.label} · {seg.date}{isActive ? " · Next" : ""}
              </span>
              <div className="mt-0.5 flex items-baseline justify-between gap-2">
                <span className={`font-display text-lg leading-tight ${TEXT_ON[i % TEXT_ON.length]}`}>
                  {(seg.percentage * 100).toFixed(0)}%
                </span>
                {showAmounts && (
                  <span className={`font-mono text-xs tabular-nums ${TEXT_ON[i % TEXT_ON.length]}`}>
                    {currency === "USD"
                      ? seg.amountUsd !== undefined
                        ? money(seg.amountUsd, "USD")
                        : "-"
                      : seg.amountZig !== undefined
                      ? money(seg.amountZig, "ZIG")
                      : "-"}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="hidden h-20 w-full overflow-hidden rounded-md border border-line sm:flex">
        {segments.map((seg, i) => {
          const isActive = i === activeIndex;
          return (
            <div
              key={seg.label}
              className={`${TINTS[i % TINTS.length]} flex flex-col justify-center border-r border-paper/40 px-3 py-2 last:border-r-0 ${
                isActive ? "ring-2 ring-inset ring-ink" : ""
              }`}
              style={{
                flexGrow: seg.percentage,
                flexBasis: 0,
                transition: animate ? "flex-grow 700ms ease-out" : undefined,
              }}
            >
              <span className={`font-mono text-[11px] uppercase tracking-wide ${TEXT_ON[i % TEXT_ON.length]} opacity-80`}>
                {seg.label} · {seg.date}{isActive ? " · Next" : ""}
              </span>
              <span className={`font-display text-lg leading-tight ${TEXT_ON[i % TEXT_ON.length]}`}>
                {(seg.percentage * 100).toFixed(0)}%
              </span>
            </div>
          );
        })}
      </div>
      {showAmounts && (
        <div className="mt-2 hidden w-full sm:flex">
          {segments.map((seg) => (
            <div
              key={seg.label}
              className="px-3 text-sm text-ink-soft tabular-nums"
              style={{ flexGrow: seg.percentage, flexBasis: 0 }}
            >
              {currency === "USD"
                ? seg.amountUsd !== undefined
                  ? money(seg.amountUsd, "USD")
                  : "-"
                : seg.amountZig !== undefined
                ? money(seg.amountZig, "ZIG")
                : "-"}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}