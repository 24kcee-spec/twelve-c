"use client";

import { useEffect, useState } from "react";
import { Button, ErrorNote, Field } from "@/components/ui";
import { money } from "@/lib/format";
import { getConfirmedPaidAmounts, parsePaymentAmountDraft } from "@/lib/qpdStatus";
import { ApiError, QpdCalculationOut } from "@/lib/types";

function parseNonNegative(raw: string): number {
  const n = parseFloat(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

/**
 * Inline payment recorder for THIS calculation's own quarter.
 *
 * Newly calculated quarters start unconfirmed (`payment_confirmed_at === null`),
 * so both inputs start blank (0.00 placeholder) rather than assuming full
 * payment. Saving calls `POST /confirm-payment`, updating both Overview and
 * Reconciliation views and propagating into subsequent quarters' calculations.
 */
export function PaymentTracker({
  calculation,
  onSubmit,
}: {
  calculation: QpdCalculationOut;
  onSubmit: (actualUsdPaid: number, actualZigPaid: number) => Promise<void>;
}) {
  const result = calculation.result_json;
  const isNotice58 = result.rule_mode === "notice58_fixed_quarterly";
  const owedUsd = result.net_payable_usd;
  const owedZig = result.net_payable_zig;
  const noTaxDue = owedUsd <= 0.01 && owedZig <= 0.01;
  const zigOnlyQuarter = !isNotice58 && owedUsd <= 0.01 && owedZig > 0.01;

  const confirmedState = getConfirmedPaidAmounts(calculation);

  const [usdInput, setUsdInput] = useState<string>(
    confirmedState.confirmed ? String(confirmedState.usd) : ""
  );
  const [zigInput, setZigInput] = useState<string>(
    isNotice58 ? "0" : confirmedState.confirmed ? String(confirmedState.zig) : ""
  );
  const [showSecondaryUsd, setShowSecondaryUsd] = useState<boolean>(
    confirmedState.confirmed && confirmedState.usd > 0.005
  );
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const next = getConfirmedPaidAmounts(calculation);
    setUsdInput(next.confirmed ? String(next.usd) : "");
    setZigInput(isNotice58 ? "0" : next.confirmed ? String(next.zig) : "");
    setShowSecondaryUsd(next.confirmed && next.usd > 0.005);
  }, [calculation, isNotice58]);

  const usdPaid = parseNonNegative(usdInput);
  const zigPaid = isNotice58 ? 0 : parseNonNegative(zigInput);
  const usdBalance = owedUsd - usdPaid;
  const zigBalance = owedZig - zigPaid;

  const isDirty =
    !confirmedState.confirmed
      ? usdInput.trim() !== "" || (!isNotice58 && zigInput.trim() !== "")
      : Math.abs(usdPaid - confirmedState.usd) > 0.001 ||
        (!isNotice58 && Math.abs(zigPaid - confirmedState.zig) > 0.001);

  function balanceInfo(balance: number, currency: "USD" | "ZIG") {
    if (balance > 0.005) {
      return { text: `Still owes ${money(balance, currency)}`, className: "text-danger" };
    }
    if (balance < -0.005) {
      return { text: `Overpaid by ${money(Math.abs(balance), currency)}`, className: "text-seal" };
    }
    if (noTaxDue) {
      return { text: "Nil due", className: "text-seal" };
    }
    return { text: "Paid in full", className: "text-seal" };
  }

  const usdInfo = balanceInfo(usdBalance, "USD");
  const zigInfo = balanceInfo(zigBalance, "ZIG");

  const paidInFullSaved =
    noTaxDue ||
    (confirmedState.confirmed &&
      owedUsd - confirmedState.usd <= 0.01 &&
      (isNotice58 || owedZig - confirmedState.zig <= 0.01));

  let statusChip = { text: "Not yet paid", className: "bg-danger-soft text-danger" };
  if (noTaxDue) {
    statusChip = { text: "Nil · no tax due", className: "bg-seal-soft text-seal" };
  } else if (paidInFullSaved) {
    statusChip = { text: "Paid in full", className: "bg-seal-soft text-seal" };
  } else if (confirmedState.confirmed) {
    statusChip = { text: "Partial payment recorded", className: "bg-zig-soft text-zig" };
  }

  function fillFullDue() {
    setUsdInput(owedUsd.toFixed(2));
    setZigInput(isNotice58 ? "0" : owedZig.toFixed(2));
    if (owedUsd > 0.005) setShowSecondaryUsd(true);
    setSaved(false);
    setError("");
  }

  async function save(e?: React.FormEvent) {
    e?.preventDefault();
    setError("");
    setSaved(false);
    const parsedUsd = parsePaymentAmountDraft(usdInput);
    const parsedZig = isNotice58 ? { valid: true as const, amount: 0 } : parsePaymentAmountDraft(zigInput);
    if (!parsedUsd.valid || !parsedZig.valid) {
      setError("Enter valid non-negative payment amounts.");
      return;
    }
    setSaving(true);
    try {
      await onSubmit(parsedUsd.amount, parsedZig.amount);
      setSaved(true);
    } catch (err) {
      setError(
        err instanceof ApiError && typeof err.detail === "string"
          ? err.detail
          : "Couldn't save this payment. Check the amounts and try again."
      );
    } finally {
      setSaving(false);
    }
  }

  const usdField = (
    <div>
      <Field
        label="USD paid"
        type="number"
        step="0.01"
        min={0}
        placeholder="0.00"
        value={usdInput}
        onChange={(e) => {
          setUsdInput(e.target.value);
          setSaved(false);
        }}
        className="tabular-nums"
      />
      <span className={`mt-1 block text-xs ${usdInfo.className}`}>{usdInfo.text}</span>
      {isNotice58 && (
        <span className="mt-0.5 block text-[11px] text-ink-faint">
          Public Notice 58 fixed obligations are USD only.
        </span>
      )}
    </div>
  );

  const zigField = !isNotice58 && (
    <div>
      <Field
        label="ZiG paid"
        type="number"
        step="0.01"
        min={0}
        placeholder="0.00"
        value={zigInput}
        onChange={(e) => {
          setZigInput(e.target.value);
          setSaved(false);
        }}
        className="tabular-nums"
      />
      <span className={`mt-1 block text-xs ${zigInfo.className}`}>{zigInfo.text}</span>
    </div>
  );

  return (
    <form onSubmit={save} className="border-b border-ink/15 bg-paper/60 px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-sm font-semibold text-ink">
              Record payment made to ZIMRA · {calculation.quarter_label || `Q${calculation.quarter}`}
            </span>
            <span className={`rounded px-2 py-0.5 font-mono text-[11px] font-medium ${statusChip.className}`}>
              {statusChip.text}
            </span>
            {zigOnlyQuarter && (
              <span className="rounded border border-zig/30 bg-zig-soft px-2 py-0.5 font-mono text-[10px] font-medium text-zig">
                100% ZiG (Par. 1B)
              </span>
            )}
          </div>
          <p className="mt-1 max-w-2xl text-[11px] leading-relaxed text-ink-faint">
            Enter only amounts already remitted. Saving records the actual payment and carries the confirmed amount into later QPD calculations.
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs text-ink-faint">
          <span>
            Net due:{" "}
            {zigOnlyQuarter ? (
              <span className="font-mono text-ink">{money(owedZig, "ZIG")}</span>
            ) : (
              <>
                <span className="font-mono text-ink">{money(owedUsd, "USD")}</span>
                {!isNotice58 && (
                  <>
                    {" / "}
                    <span className="font-mono text-ink">{money(owedZig, "ZIG")}</span>
                  </>
                )}
              </>
            )}
          </span>
          {!noTaxDue && (
            <button
              type="button"
              onClick={fillFullDue}
              className="font-medium text-brass hover:underline"
            >
              Fill full due
            </button>
          )}
        </div>
      </div>

      <div
        className={`mt-3 grid grid-cols-1 gap-3 sm:items-start ${
          isNotice58 || zigOnlyQuarter ? "sm:grid-cols-[1fr_auto]" : "sm:grid-cols-[1fr_1fr_auto]"
        }`}
      >
        {zigOnlyQuarter ? (
          <div className="space-y-2">
            {zigField}
            <div>
              <button
                type="button"
                onClick={() => setShowSecondaryUsd((s) => !s)}
                aria-expanded={showSecondaryUsd}
                className="text-xs font-medium text-ink-faint hover:text-ink"
              >
                {showSecondaryUsd ? "Hide USD payment" : "Add USD payment (if any)"}
              </button>
              {showSecondaryUsd && <div className="mt-2">{usdField}</div>}
            </div>
          </div>
        ) : (
          <>
            {usdField}
            {zigField}
          </>
        )}

        <div className="sm:pt-6">
          <Button
            type="submit"
            variant={isDirty || (!confirmedState.confirmed && !noTaxDue) ? "primary" : "secondary"}
            className="w-full whitespace-nowrap sm:w-auto"
            disabled={saving}
          >
            {saving ? "Saving..." : confirmedState.confirmed ? "Update payment" : noTaxDue ? "Confirm nil" : "Save payment"}
          </Button>
          {saved && !saving && (
            <span className="mt-1 block text-center text-xs font-medium text-seal sm:text-left">
              Saved &amp; synced
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="mt-3">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
    </form>
  );
}