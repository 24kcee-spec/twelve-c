"use client";

function moneyInput({
  value,
  onChange,
  accent,
  ariaLabel,
}: {
  value: number;
  onChange: (v: number) => void;
  accent: "usd" | "zig";
  ariaLabel: string;
}) {
  const display = value === 0 ? "" : String(value);
  return (
    <input
      type="number"
      step="0.01"
      min={0}
      aria-label={ariaLabel}
      value={display}
      placeholder="0.00"
      onChange={(e) => {
        const parsed = parseFloat(e.target.value);
        onChange(Number.isFinite(parsed) && parsed >= 0 ? parsed : 0);
      }}
      className={`w-28 rounded border border-line bg-surface px-2 py-1 text-right font-mono text-sm tabular-nums text-ink outline-none placeholder:text-ink-faint/50 ${
        accent === "usd" ? "focus:border-usd" : "focus:border-zig"
      }`}
    />
  );
}

export function CurrencyPairInput({
  label,
  usdValue,
  zigValue,
  onUsdChange,
  onZigChange,
}: {
  label: string;
  usdValue: number;
  zigValue: number;
  onUsdChange: (v: number) => void;
  onZigChange: (v: number) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-2 border-b border-line py-2.5 last:border-b-0 sm:grid-cols-[1fr_auto_auto] sm:items-center sm:gap-3 sm:py-2">
      <span className="text-sm text-ink-soft">{label}</span>
      <div className="flex flex-wrap items-center gap-3 sm:contents">
        <div className="flex items-center gap-1">
          <span className="font-mono text-xs text-usd">USD</span>
          {moneyInput({ value: usdValue, onChange: onUsdChange, accent: "usd", ariaLabel: `${label} USD` })}
        </div>
        <div className="flex items-center gap-1">
          <span className="font-mono text-xs text-zig">ZiG</span>
          {moneyInput({ value: zigValue, onChange: onZigChange, accent: "zig", ariaLabel: `${label} ZiG` })}
        </div>
      </div>
    </div>
  );
}
