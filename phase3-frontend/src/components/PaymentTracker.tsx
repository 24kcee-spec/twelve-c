"use client";

import { useEffect, useState } from "react";
import { Button, ErrorNote, Field } from "@/components/ui";
import { api, extractApiErrorMessage } from "@/lib/api";
import { money } from "@/lib/format";
import { getConfirmedPaidAmounts, parsePaymentAmountDraft } from "@/lib/qpdStatus";
import { ApiError, QpdCalculationOut, QpdPaymentOut } from "@/lib/types";

function parseNonNegative(raw: string): number {
  const n = parseFloat(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

/**
 * Inline payment recorder + multi-payment/reversal ledger for a QPD calculation.
 *
 * - Supports quick total confirmation (`POST /confirm-payment`) so single-payment
 *   or nil confirmations take one click.
 * - Supports append-only dated payments with TaRMS/bank references and reversals
 *   (`POST /payments`), automatically recomputing `actual_usd_paid` and
 *   `actual_zig_paid` so subsequent quarters carry forward accurate totals.
 */
export function PaymentTracker({
  calculation,
  onSubmit,
  onCalculationUpdated,
}: {
  calculation: QpdCalculationOut;
  onSubmit: (actualUsdPaid: number, actualZigPaid: number) => Promise<void>;
  onCalculationUpdated?: (updated: QpdCalculationOut) => void;
}) {
  const result = calculation.result_json;
  const isNotice58 = result.rule_mode === "notice58_fixed_quarterly";
  const isActive = (calculation.status ?? "active") === "active";
  const owedUsd = result.net_payable_usd;
  const owedZig = result.net_payable_zig;
  const noTaxDue = owedUsd <= 0.01 && owedZig <= 0.01;
  const zigOnlyQuarter = !isNotice58 && owedUsd <= 0.01 && owedZig > 0.01;

  const confirmedState = getConfirmedPaidAmounts(calculation);
  const payments = calculation.payments ?? [];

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

  // Dated ledger entry form state
  const [ledgerOpen, setLedgerOpen] = useState<boolean>(payments.length > 0);
  const [entryDate, setEntryDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [entryCurrency, setEntryCurrency] = useState<"USD" | "ZIG">(zigOnlyQuarter ? "ZIG" : "USD");
  const [entryAmount, setEntryAmount] = useState<string>("");
  const [entryRef, setEntryRef] = useState<string>("");
  const [entryEvidence, setEntryEvidence] = useState<string>("");
  const [addingEntry, setAddingEntry] = useState(false);
  const [reversingId, setReversingId] = useState<string | null>(null);
  const [pendingIdempotencyKey, setPendingIdempotencyKey] = useState<string | null>(null);

  useEffect(() => {
    const next = getConfirmedPaidAmounts(calculation);
    setUsdInput(next.confirmed ? String(next.usd) : "");
    setZigInput(isNotice58 ? "0" : next.confirmed ? String(next.zig) : "");
    setShowSecondaryUsd(next.confirmed && next.usd > 0.005);
    setEntryCurrency(zigOnlyQuarter ? "ZIG" : "USD");
    setPendingIdempotencyKey(null);
    if ((calculation.payments?.length ?? 0) > 0) setLedgerOpen(true);
  }, [calculation, isNotice58, zigOnlyQuarter]);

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
      return { text: "Nil \u00B7 no tax due", className: "text-seal" };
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

  let statusChip = { text: "Unpaid", textClass: "text-danger", dotClass: "bg-danger" };
  if (noTaxDue) {
    statusChip = { text: "Nil due", textClass: "text-seal", dotClass: "bg-seal" };
  } else if (paidInFullSaved) {
    statusChip = { text: "Paid in full", textClass: "text-seal", dotClass: "bg-seal" };
  } else if (confirmedState.confirmed) {
    statusChip = { text: "Part paid", textClass: "text-zig", dotClass: "bg-zig" };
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
    if (!isActive) return;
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

  async function handleAddLedgerPayment() {
    if (!isActive) return;
    setError("");
    setSaved(false);
    const parsed = Number(entryAmount);
    if (!Number.isFinite(parsed) || !(parsed > 0)) {
      setError("Enter a payment amount greater than zero.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) {
      setError("Enter a valid payment date (YYYY-MM-DD).");
      return;
    }
    const idempotencyKey =
      pendingIdempotencyKey ??
      (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `pay-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
    if (!pendingIdempotencyKey) {
      setPendingIdempotencyKey(idempotencyKey);
    }
    setAddingEntry(true);
    try {
      const { calculation: updated } = await api.addPayment(calculation.business_id, calculation.id, {
        payment_date: entryDate,
        currency: isNotice58 ? "USD" : entryCurrency,
        amount: parsed,
        reference: entryRef.trim() || null,
        evidence_reference: entryEvidence.trim() || null,
        is_reversal: false,
        idempotency_key: idempotencyKey,
      });
      setEntryAmount("");
      setEntryRef("");
      setEntryEvidence("");
      setPendingIdempotencyKey(null);
      setSaved(true);
      onCalculationUpdated?.(updated);
    } catch (err) {
      setError(extractApiErrorMessage(err, "Couldn't add payment entry."));
    } finally {
      setAddingEntry(false);
    }
  }

  async function handleReversePayment(payment: QpdPaymentOut) {
    if (!isActive || payment.is_reversal) return;
    setError("");
    setSaved(false);
    setReversingId(payment.id);
    try {
      const { calculation: updated } = await api.addPayment(calculation.business_id, calculation.id, {
        payment_date: new Date().toISOString().slice(0, 10),
        currency: payment.currency,
        amount: payment.amount,
        reference: payment.reference ? `Reversal: ${payment.reference}` : "Payment reversal",
        evidence_reference: payment.evidence_reference ?? null,
        is_reversal: true,
        idempotency_key: `rev-${payment.id}`,
      });
      setSaved(true);
      onCalculationUpdated?.(updated);
    } catch (err) {
      setError(extractApiErrorMessage(err, "Couldn't reverse that payment entry."));
    } finally {
      setReversingId(null);
    }
  }

  const usdField = (
    <div>
      <Field
        label="Total USD remitted"
        type="number"
        step="0.01"
        min={0}
        disabled={!isActive}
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
        label="Total ZiG remitted"
        type="number"
        step="0.01"
        min={0}
        disabled={!isActive}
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
    <div className="border-b border-ink/15 bg-paper/60 px-4 py-4 sm:px-5">
      <form onSubmit={save}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-sm font-semibold text-ink">
                Payments remitted · {calculation.quarter_label || `Q${calculation.quarter}`}
              </span>
              <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${statusChip.textClass}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${statusChip.dotClass}`} />
                {statusChip.text}
              </span>
              {zigOnlyQuarter && (
                <span className="text-xs font-medium text-zig">
                  · ZiG only (Par. 1B)
                </span>
              )}
              {!isActive && (
                <span className="text-xs text-ink-faint">
                  ·{" "}
                  {calculation.status === "voided"
                    ? `Voided${calculation.voided_at ? ` ${calculation.voided_at.slice(0, 10)}` : ""} · read only`
                    : "Superseded · read only"}
                </span>
              )}
            </div>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-ink-faint">
              Enter the cumulative amount remitted for this quarter — saving posts only the difference against the ledger. Use the ledger below for individual dated PRNs (do not enter the same payment in both places).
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
            {!noTaxDue && isActive && (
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
              {isActive && (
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
              )}
            </div>
          ) : (
            <>
              {usdField}
              {zigField}
            </>
          )}

          {isActive && (
            <div className="sm:pt-6">
              <Button
                type="submit"
                variant={isDirty || (!confirmedState.confirmed && !noTaxDue) ? "primary" : "secondary"}
                className="w-full whitespace-nowrap sm:w-auto"
                disabled={saving}
              >
                {saving
                  ? "Saving..."
                  : confirmedState.confirmed
                    ? "Update total paid"
                    : noTaxDue
                      ? "Confirm nil"
                      : "Save total paid"}
              </Button>
              {saved && !saving && (
                <span className="mt-1 block text-center text-xs font-medium text-seal sm:text-left">
                  Saved &amp; synced
                </span>
              )}
            </div>
          )}
        </div>
      </form>

      <div className="mt-3 border-t border-line/80 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setLedgerOpen((open) => !open)}
            aria-expanded={ledgerOpen}
            className="text-xs font-medium text-ink-soft hover:text-ink"
          >
            {ledgerOpen
              ? `Hide payment ledger (${payments.length})`
              : `Itemised payment ledger & receipts (${payments.length})`}
          </button>
          {payments.length > 0 && (
            <span className="font-mono text-[11px] text-ink-faint">
              Net recorded: {money(confirmedState.usd, "USD")}
              {!isNotice58 ? ` · ${money(confirmedState.zig, "ZIG")}` : ""}
            </span>
          )}
        </div>

        {ledgerOpen && (
          <div className="mt-3 space-y-3">
            <p className="text-xs leading-relaxed text-ink-faint">
              Record each distinct remittance or reversal separately from the total above.
            </p>
            {payments.length > 0 ? (
              <div className="divide-y divide-line border-y border-line">
                {payments.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <span className="font-mono text-ink-faint">{p.payment_date}</span>
                        {p.is_date_inferred && (
                          <span
                            title="Date inferred from a carried-forward or prior aggregate payment record. Confirm against bank or TaRMS receipt."
                            className="text-xs text-zig"
                          >
                            Inferred date
                          </span>
                        )}
                        <span
                          className={`text-xs font-medium ${
                            p.is_reversal
                              ? "text-danger"
                              : p.currency === "USD"
                                ? "text-usd"
                                : "text-zig"
                          }`}
                        >
                          {p.is_reversal ? `Reversal · ${p.currency}` : p.currency}
                        </span>
                        <span
                          className={`font-mono font-semibold tabular-nums ${
                            p.is_reversal ? "text-danger" : "text-ink"
                          }`}
                        >
                          {p.is_reversal ? "-" : "+"}
                          {money(p.amount, p.currency)}
                        </span>
                      </div>
                      {p.is_date_inferred && (
                        <p className="text-[11px] text-zig">
                          Inferred date — verify against bank or TaRMS receipt.
                        </p>
                      )}
                      {(p.reference || p.evidence_reference) && (
                        <p className="text-[11px] text-ink-faint">
                          {p.reference ? (
                            <>
                              Ref <span className="font-mono text-ink-soft">{p.reference}</span>
                            </>
                          ) : null}
                          {p.reference && p.evidence_reference ? " · " : ""}
                          {p.evidence_reference ? (
                            <>
                              Evidence <span className="font-mono text-ink-soft">{p.evidence_reference}</span>
                            </>
                          ) : null}
                        </p>
                      )}
                    </div>
                    {isActive && !p.is_reversal && (
                      <button
                        type="button"
                        onClick={() => handleReversePayment(p)}
                        disabled={reversingId === p.id}
                        className="rounded border border-line px-2 py-1 text-[11px] text-ink-faint transition hover:border-danger/40 hover:bg-danger-soft hover:text-danger disabled:opacity-50"
                      >
                        {reversingId === p.id ? "Reversing..." : "Reverse"}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-ink-faint">
                No individual remittances itemised yet.
              </p>
            )}

            {isActive && (
              <div className="grid grid-cols-1 gap-2 border-t border-line pt-3 sm:grid-cols-5 sm:items-end">
                <Field
                  label="Payment date"
                  type="date"
                  value={entryDate}
                  onChange={(e) => {
                    setEntryDate(e.target.value);
                    setPendingIdempotencyKey(null);
                  }}
                />
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-ink-soft">
                    Currency
                  </label>
                  <select
                    aria-label="Payment currency"
                    value={isNotice58 ? "USD" : entryCurrency}
                    disabled={isNotice58}
                    onChange={(e) => {
                      setEntryCurrency(e.target.value === "ZIG" ? "ZIG" : "USD");
                      setPendingIdempotencyKey(null);
                    }}
                    className="w-full rounded-md border border-line bg-paper px-2.5 py-2 text-sm text-ink focus:border-usd focus:outline-none"
                  >
                    <option value="USD">USD</option>
                    {!isNotice58 && <option value="ZIG">ZiG</option>}
                  </select>
                </div>
                <Field
                  label="Amount"
                  type="number"
                  step="0.01"
                  min={0.01}
                  placeholder="0.00"
                  value={entryAmount}
                  onChange={(e) => {
                    setEntryAmount(e.target.value);
                    setPendingIdempotencyKey(null);
                  }}
                  className="tabular-nums"
                />
                <Field
                  label="TaRMS / bank ref"
                  type="text"
                  placeholder="PRN-2026-..."
                  value={entryRef}
                  onChange={(e) => {
                    setEntryRef(e.target.value);
                    setPendingIdempotencyKey(null);
                  }}
                />
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={addingEntry}
                    onClick={handleAddLedgerPayment}
                    className="w-full whitespace-nowrap"
                  >
                    {addingEntry ? "Adding..." : "Add payment"}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {error && (
        <div className="mt-3">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
    </div>
  );
}