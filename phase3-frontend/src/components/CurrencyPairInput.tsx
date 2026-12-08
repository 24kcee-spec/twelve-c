"use client";

import { useEffect, useState } from "react";

function parseDraft(raw: string): { valid: boolean; value: number; message?: string } {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { valid: true, value: 0 };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return { valid: false, value: 0, message: "Enter a valid number." };
  }
  if (parsed < 0) {
    return { valid: false, value: 0, message: "Must be 0 or greater." };
  }
  return { valid: true, value: parsed };
}

export function CurrencyPairInput({
  label,
  usdValue,
  zigValue,
  onUsdChange,
  onZigChange,
  onValidityChange,
  hint,
}: {
  label: string;
  usdValue: number;
  zigValue: number;
  onUsdChange: (v: number) => void;
  onZigChange: (v: number) => void;
  onValidityChange?: (valid: boolean) => void;
  hint?: string;
}) {
  const [usdDraft, setUsdDraft] = useState<string>(() => (usdValue === 0 ? "" : String(usdValue)));
  const [zigDraft, setZigDraft] = useState<string>(() => (zigValue === 0 ? "" : String(zigValue)));
  const [usdError, setUsdError] = useState<string | null>(null);
  const [zigError, setZigError] = useState<string | null>(null);

  useEffect(() => {
    const current = parseDraft(usdDraft);
    if (current.valid && Math.abs(current.value - usdValue) > 1e-9) {
      setUsdDraft(usdValue === 0 ? "" : String(usdValue));
      setUsdError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usdValue]);

  useEffect(() => {
    const current = parseDraft(zigDraft);
    if (current.valid && Math.abs(current.value - zigValue) > 1e-9) {
      setZigDraft(zigValue === 0 ? "" : String(zigValue));
      setZigError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zigValue]);

  useEffect(() => {
    onValidityChange?.(!usdError && !zigError);
  }, [usdError, zigError, onValidityChange]);

  function handleUsdInput(raw: string) {
    setUsdDraft(raw);
    const check = parseDraft(raw);
    if (check.valid) {
      setUsdError(null);
      onUsdChange(check.value);
    } else {
      setUsdError(check.message ?? "Invalid amount.");
    }
  }

  function handleZigInput(raw: string) {
    setZigDraft(raw);
    const check = parseDraft(raw);
    if (check.valid) {
      setZigError(null);
      onZigChange(check.value);
    } else {
      setZigError(check.message ?? "Invalid amount.");
    }
  }

  return (
    <div className="border-b border-line py-2.5 last:border-b-0 sm:py-2">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-center sm:gap-3">
        <div className="min-w-0">
          <span className="block text-sm text-ink-soft">{label}</span>
          {hint && <span className="mt-0.5 block text-xs text-ink-faint">{hint}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:contents">
          <div className="flex items-center gap-1">
            <span className="font-mono text-xs text-usd">USD</span>
            <input
              type="text"
              inputMode="decimal"
              aria-label={`${label} USD`}
              aria-invalid={Boolean(usdError) || undefined}
              value={usdDraft}
              placeholder="0.00"
              onChange={(e) => handleUsdInput(e.target.value)}
              className={`w-28 rounded border bg-surface px-2 py-1 text-right font-mono text-sm tabular-nums text-ink outline-none placeholder:text-ink-faint/50 ${
                usdError ? "border-danger focus:border-danger" : "border-line focus:border-usd"
              }`}
            />
          </div>
          <div className="flex items-center gap-1">
            <span className="font-mono text-xs text-zig">ZiG</span>
            <input
              type="text"
              inputMode="decimal"
              aria-label={`${label} ZiG`}
              aria-invalid={Boolean(zigError) || undefined}
              value={zigDraft}
              placeholder="0.00"
              onChange={(e) => handleZigInput(e.target.value)}
              className={`w-28 rounded border bg-surface px-2 py-1 text-right font-mono text-sm tabular-nums text-ink outline-none placeholder:text-ink-faint/50 ${
                zigError ? "border-danger focus:border-danger" : "border-line focus:border-zig"
              }`}
            />
          </div>
        </div>
      </div>
      {(usdError || zigError) && (
        <div className="mt-1 flex flex-wrap gap-3 text-xs text-danger sm:justify-end">
          {usdError && <span>USD: {usdError}</span>}
          {zigError && <span>ZiG: {zigError}</span>}
        </div>
      )}
    </div>
  );
}
