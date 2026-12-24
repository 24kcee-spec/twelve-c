"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api, extractApiErrorMessage } from "@/lib/api";
import { money, percent } from "@/lib/format";
import { buildRecalculationCreatePayload, findStaleCarryForwardQuarters } from "@/lib/qpdPreview";
import {
  getQuarterReconciliationStatus,
  parsePaymentAmountDraft,
  QUARTER_DATES,
} from "@/lib/qpdStatus";
import { BusinessCompliance, QpdCalculationOut, QuarterBreakdown } from "@/lib/types";
import { loadWorkingPaperMeta, type WorkingPaperMeta } from "@/lib/workingPaperMeta";
import { Button } from "@/components/ui";

function moneyOrDash(value: number | null, currency: "USD" | "ZIG"): string {
  return value === null ? "\u2014" : money(value, currency);
}

function parseNonNegative(raw: string): number {
  const n = parseFloat(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

type DraftMap = Record<string, { usd: string; zig: string }>;

function draftsFromQuarters(quarters: QuarterBreakdown[]): DraftMap {
  const next: DraftMap = {};
  for (const q of quarters) {
    if (!q.has_calculation || !q.calculation_id) continue;
    const confirmed = Boolean(q.payment_confirmed_at);
    next[q.calculation_id] = {
      usd: confirmed ? String(q.actual_usd_paid ?? 0) : "",
      zig: confirmed ? String(q.actual_zig_paid ?? 0) : "",
    };
  }
  return next;
}

export function ReconciliationPanel({
  businessId,
  taxYear,
  calculations,
  workingPaperMeta,
  onConfirmPayment,
  onCalculationsSynced,
}: {
  businessId: string;
  taxYear: number;
  calculations?: QpdCalculationOut[];
  workingPaperMeta?: Partial<WorkingPaperMeta>;
  onConfirmPayment?: (calcId: string, actualUsdPaid: number, actualZigPaid: number) => Promise<void>;
  onCalculationsSynced?: (nextCalculations: QpdCalculationOut[]) => void;
}) {
  const initialCompliance = api.peekCompliance(businessId, taxYear) ?? null;
  const [data, setData] = useState<BusinessCompliance | null>(initialCompliance);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!initialCompliance);
  const [downloading, setDownloading] = useState<"excel" | "pdf" | null>(null);
  const [downloadError, setDownloadError] = useState("");

  const [drafts, setDrafts] = useState<DraftMap>(() =>
    initialCompliance ? draftsFromQuarters(initialCompliance.quarters) : {}
  );
  const [savingCalcId, setSavingCalcId] = useState<string | null>(null);
  const [savedCalcId, setSavedCalcId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [syncingCarryForward, setSyncingCarryForward] = useState(false);
  const [syncError, setSyncError] = useState("");
  const [localSyncCounter, setLocalSyncCounter] = useState(0);
  const dirtyDraftsRef = useRef<Set<string>>(new Set());
  const scopeKeyRef = useRef(`${businessId}:${taxYear}`);

  const syncSignature = useMemo(() => {
    if (!calculations) return "standalone";
    return calculations
      .filter((c) => c.tax_year === taxYear)
      .map(
        (c) =>
          `${c.id}:${c.payment_confirmed_at ?? ""}:${c.actual_usd_paid ?? ""}:${c.actual_zig_paid ?? ""}`
      )
      .sort()
      .join("|");
  }, [calculations, taxYear]);

  useEffect(() => {
    let cancelled = false;
    const scopeKey = `${businessId}:${taxYear}`;
    if (scopeKeyRef.current !== scopeKey) {
      scopeKeyRef.current = scopeKey;
      dirtyDraftsRef.current = new Set();
    }

    const cached = api.peekCompliance(businessId, taxYear);
    if (cached) {
      setData(cached);
      setDrafts((prev) => {
        const next = draftsFromQuarters(cached.quarters);
        for (const id of dirtyDraftsRef.current) {
          if (prev[id]) next[id] = prev[id];
        }
        return next;
      });
      setLoading(false);
    } else if (!data || data.tax_year !== taxYear || data.business_id !== businessId) {
      setLoading(true);
    }
    setError("");

    api
      .getCompliance(businessId, taxYear, {
        force: Boolean(cached) || syncSignature !== "standalone",
      })
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setDrafts((prev) => {
          const next = draftsFromQuarters(d.quarters);
          for (const id of dirtyDraftsRef.current) {
            if (prev[id]) next[id] = prev[id];
          }
          return next;
        });
      })
      .catch(() => {
        if (!cancelled && !cached) setError("Couldn't load the reconciliation view.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, taxYear, syncSignature, localSyncCounter]);

  async function handleDownload(kind: "excel" | "pdf") {
    setDownloading(kind);
    setDownloadError("");
    try {
      const meta = workingPaperMeta ?? loadWorkingPaperMeta(businessId);
      if (kind === "excel") {
        await api.downloadWorkingPapersExcel(businessId, taxYear, meta);
      } else {
        await api.downloadWorkingPapersPdf(businessId, taxYear, meta);
      }
    } catch (err) {
      setDownloadError(extractApiErrorMessage(err, "Download failed."));
    } finally {
      setDownloading(null);
    }
  }

  function updateDraft(calcId: string, field: "usd" | "zig", value: string) {
    dirtyDraftsRef.current.add(calcId);
    setDrafts((prev) => ({
      ...prev,
      [calcId]: {
        usd: field === "usd" ? value : (prev[calcId]?.usd ?? ""),
        zig: field === "zig" ? value : (prev[calcId]?.zig ?? ""),
      },
    }));
    setSavedCalcId((curr) => (curr === calcId ? null : curr));
    setRowError((prev) => {
      if (!prev[calcId]) return prev;
      const copy = { ...prev };
      delete copy[calcId];
      return copy;
    });
  }

  function fillQuarterDue(q: QuarterBreakdown) {
    if (!q.calculation_id) return;
    const isNotice58 = q.rule_mode === "notice58_fixed_quarterly";
    dirtyDraftsRef.current.add(q.calculation_id);
    setDrafts((prev) => ({
      ...prev,
      [q.calculation_id!]: {
        usd: (q.net_due_usd ?? 0).toFixed(2),
        zig: isNotice58 ? "0" : (q.net_due_zig ?? 0).toFixed(2),
      },
    }));
    setSavedCalcId((curr) => (curr === q.calculation_id ? null : curr));
  }

  async function saveQuarterPayment(q: QuarterBreakdown) {
    if (!q.calculation_id) return;
    const calcId = q.calculation_id;
    const draft = drafts[calcId] ?? { usd: "", zig: "" };
    const parsedUsd = parsePaymentAmountDraft(draft.usd);
    const parsedZig = parsePaymentAmountDraft(draft.zig);
    if (!parsedUsd.valid || !parsedZig.valid) {
      setRowError((prev) => ({
        ...prev,
        [calcId]: "Enter valid non-negative payment amounts.",
      }));
      return;
    }
    const usdPaid = parsedUsd.amount;
    const zigPaid = parsedZig.amount;

    setSavingCalcId(calcId);
    setSavedCalcId(null);
    setRowError((prev) => {
      const copy = { ...prev };
      delete copy[calcId];
      return copy;
    });

    try {
      if (onConfirmPayment) {
        await onConfirmPayment(calcId, usdPaid, zigPaid);
      } else {
        await api.confirmActualPayment(businessId, calcId, {
          actual_usd_paid: usdPaid,
          actual_zig_paid: zigPaid,
        });
        setLocalSyncCounter((n) => n + 1);
      }
      dirtyDraftsRef.current.delete(calcId);
      setSavedCalcId(calcId);
    } catch (err) {
      setRowError((prev) => ({
        ...prev,
        [calcId]: extractApiErrorMessage(err, "Couldn't save payment."),
      }));
    } finally {
      setSavingCalcId(null);
    }
  }

  const staleCarryForwardQuarters = useMemo(
    () => (data ? findStaleCarryForwardQuarters(data.quarters) : []),
    [data]
  );

  async function handleSyncCarryForward() {
    if (!data || staleCarryForwardQuarters.length === 0) return;
    setSyncingCarryForward(true);
    setSyncError("");
    try {
      const currentCalcs =
        calculations && calculations.length > 0
          ? calculations
          : await api.listCalculations(businessId, { force: true });

      for (const quarterNum of staleCarryForwardQuarters) {
        const row = data.quarters.find((q) => q.quarter === quarterNum);
        if (!row?.calculation_id) continue;
        const existingCalc = currentCalcs.find((c) => c.id === row.calculation_id);
        if (!existingCalc) {
          throw new Error(`Saved inputs for QPD${quarterNum} could not be found.`);
        }
        const payload = buildRecalculationCreatePayload(existingCalc);
        const created = await api.createCalculation(businessId, payload);
        if (created.payment_confirmed_at === null && existingCalc.payment_confirmed_at !== null) {
          await api.confirmActualPayment(businessId, created.id, {
            actual_usd_paid: existingCalc.actual_usd_paid ?? 0,
            actual_zig_paid: existingCalc.actual_zig_paid ?? 0,
          });
        }
      }

      const refreshedCalcs = await api.listCalculations(businessId, { force: true });
      onCalculationsSynced?.(refreshedCalcs);
      setLocalSyncCounter((n) => n + 1);
    } catch (err) {
      setSyncError(extractApiErrorMessage(err, "Couldn't sync carried-forward quarters."));
    } finally {
      setSyncingCarryForward(false);
    }
  }

  if (loading) {
    return <div className="h-40 animate-pulse border border-line bg-surface" />;
  }

  if (error) {
    return (
      <div className="border border-line bg-surface p-4">
        <p className="text-sm text-danger">{error}</p>
      </div>
    );
  }

  if (!data) return null;

  if (!data.has_data) {
    return (
      <div className="border border-line bg-surface p-4 sm:p-6">
        <div className="font-mono text-[10px] tracking-wide text-ink-faint">
          RECONCILIATION {"\u00B7"} {taxYear}
        </div>
        <p className="mt-2 text-sm text-ink-faint">
          Run a QPD calculation for {taxYear} to see your quarter-by-quarter reconciliation.
        </p>
      </div>
    );
  }

  const totalConfirmedUsd = data.quarters
    .filter((q) => q.has_calculation && q.payment_confirmed_at)
    .reduce((sum, q) => sum + (q.actual_usd_paid ?? 0), 0);
  const totalConfirmedZig = data.quarters
    .filter((q) => q.has_calculation && q.payment_confirmed_at)
    .reduce((sum, q) => sum + (q.actual_zig_paid ?? 0), 0);

  const totalRemainingUsd = data.quarters
    .filter((q) => q.has_calculation)
    .reduce((sum, q) => {
      const paid = q.payment_confirmed_at ? (q.actual_usd_paid ?? 0) : 0;
      return sum + Math.max(0, (q.net_due_usd ?? 0) - paid);
    }, 0);
  const totalRemainingZig = data.quarters
    .filter((q) => q.has_calculation)
    .reduce((sum, q) => {
      const paid = q.payment_confirmed_at ? (q.actual_zig_paid ?? 0) : 0;
      return sum + Math.max(0, (q.net_due_zig ?? 0) - paid);
    }, 0);

  const unconfirmedQuarters = data.quarters
    .filter((q) => {
      const recon = getQuarterReconciliationStatus({
        hasCalculation: q.has_calculation,
        netDueUsd: q.net_due_usd,
        netDueZig: q.net_due_zig,
        actualUsdPaid: q.actual_usd_paid,
        actualZigPaid: q.actual_zig_paid,
        paymentConfirmedAt: q.payment_confirmed_at,
      });
      return recon.status === "unpaid";
    })
    .map((q) => q.quarter_label || `Q${q.quarter}`);

  const calculatedQuarters = data.quarters.filter((q) => q.has_calculation);
  const confirmedQuarterCount = calculatedQuarters.filter((q) => Boolean(q.payment_confirmed_at)).length;
  const isAllNotice58 =
    calculatedQuarters.length > 0 &&
    calculatedQuarters.every((q) => q.rule_mode === "notice58_fixed_quarterly");

  function computeRowView(q: QuarterBreakdown) {
    const calcId = q.calculation_id!;
    const draft = drafts[calcId] ?? { usd: "", zig: "" };
    const recon = getQuarterReconciliationStatus({
      hasCalculation: q.has_calculation,
      netDueUsd: q.net_due_usd,
      netDueZig: q.net_due_zig,
      actualUsdPaid: q.actual_usd_paid,
      actualZigPaid: q.actual_zig_paid,
      paymentConfirmedAt: q.payment_confirmed_at,
    });
    const draftUsd = parseNonNegative(draft.usd);
    const draftZig = parseNonNegative(draft.zig);
    const netDueUsd = q.net_due_usd ?? 0;
    const netDueZig = q.net_due_zig ?? 0;
    const remUsd = Math.max(0, netDueUsd - draftUsd);
    const remZig = Math.max(0, netDueZig - draftZig);

    const savedPaidUsd = recon.confirmed ? (q.actual_usd_paid ?? 0) : 0;
    const savedPaidZig = recon.confirmed ? (q.actual_zig_paid ?? 0) : 0;
    const isDirty = !recon.confirmed
      ? draft.usd.trim() !== "" || draft.zig.trim() !== ""
      : Math.abs(draftUsd - savedPaidUsd) > 0.001 || Math.abs(draftZig - savedPaidZig) > 0.001;

    const isNotice58 = q.rule_mode === "notice58_fixed_quarterly";
    const zigOnlyQuarter = !isNotice58 && netDueUsd <= 0.01 && netDueZig > 0.01;
    const statusBadge =
      recon.status === "nil_settled"
        ? { label: "Nil \u00B7 no tax due", className: "bg-seal-soft text-seal" }
        : recon.status === "unpaid"
          ? { label: "Unpaid", className: "bg-danger-soft text-danger" }
          : recon.status === "paid"
            ? { label: "Paid", className: "bg-seal-soft text-seal" }
            : { label: "Partial", className: "bg-zig-soft text-zig" };

    return {
      calcId,
      draft,
      recon,
      remUsd,
      remZig,
      isDirty,
      isNotice58,
      zigOnlyQuarter,
      statusBadge,
    };
  }

  return (
    <div className="border border-ink/15 bg-surface">
      {/* Top summary strip synced with payments */}
      <div className="grid grid-cols-2 divide-x divide-y divide-line border-b border-ink/15 sm:grid-cols-4 sm:divide-y-0">
        <div className="px-4 py-3.5 sm:px-5">
          <div className="text-xs text-ink-faint">Confirmed paid ({taxYear})</div>
          <div className="mt-1 font-display text-xl font-medium tabular-nums text-seal">
            {money(totalConfirmedUsd, "USD")}
          </div>
          <div className="font-mono text-xs tabular-nums text-ink-soft">
            {isAllNotice58 ? "USD only (Notice 58)" : money(totalConfirmedZig, "ZIG")}
          </div>
        </div>
        <div className="px-4 py-3.5 sm:px-5">
          <div className="text-xs text-ink-faint">Still owing (calculated quarters)</div>
          <div
            className={`mt-1 font-display text-xl font-medium tabular-nums ${
              totalRemainingUsd > 0.01 ? "text-danger" : "text-seal"
            }`}
          >
            {money(totalRemainingUsd, "USD")}
          </div>
          <div
            className={`font-mono text-xs tabular-nums ${
              !isAllNotice58 && totalRemainingZig > 0.01
                ? "font-semibold text-danger"
                : "text-ink-soft"
            }`}
          >
            {isAllNotice58 ? "USD only (Notice 58)" : money(totalRemainingZig, "ZIG")}
          </div>
        </div>
        <div className="px-4 py-3.5 sm:px-5">
          <div className="text-xs text-ink-faint">
            {isAllNotice58 ? "Annual fixed obligation" : "Est. annual tax (latest run)"}
          </div>
          <div className="mt-1 font-display text-xl font-medium tabular-nums text-ink">
            {money(data.usd?.reference_tax ?? 0, "USD")}
          </div>
          <div className="font-mono text-xs tabular-nums text-ink-soft">
            {isAllNotice58 ? "4 fixed USD QPDs" : money(data.zig?.reference_tax ?? 0, "ZIG")}
          </div>
        </div>
        <div className="px-4 py-3.5 sm:px-5">
          <div className="text-xs text-ink-faint">Payments recorded</div>
          <div className="mt-1 font-display text-xl font-medium tabular-nums text-ink">{confirmedQuarterCount} / {calculatedQuarters.length}</div>
          <div className="font-mono text-xs text-ink-soft">calculated quarters confirmed</div>
        </div>
      </div>

      <div className="p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="font-mono text-[10px] tracking-wide text-ink-faint">
            QUARTER-BY-QUARTER {"\u00B7"} {taxYear}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => handleDownload("excel")}
              disabled={downloading !== null}
            >
              {downloading === "excel" ? "Preparing\u2026" : "Download Working Papers (Excel)"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => handleDownload("pdf")}
              disabled={downloading !== null}
            >
              {downloading === "pdf" ? "Preparing\u2026" : "Download Working Papers (PDF)"}
            </Button>
          </div>
        </div>

        {unconfirmedQuarters.length > 0 && (
          <div className="mt-3 rounded border border-zig/30 bg-zig-soft px-3 py-2 text-xs text-ink-soft">
            Unrecorded payments for{" "}
            <span className="font-semibold text-ink">{unconfirmedQuarters.join(", ")}</span>. Write down
            what you actually paid inline below and save so your reconciliation stays up to date.
          </div>
        )}

        {staleCarryForwardQuarters.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded border border-danger/30 bg-danger-soft px-3 py-2.5 text-xs text-danger">
            <span>
              Prior-quarter payments changed after{" "}
              {staleCarryForwardQuarters.map((q) => `QPD${q}`).join(", ")}{" "}
              {staleCarryForwardQuarters.length === 1 ? "was" : "were"} calculated. Sync to
              recalculate carried-forward net due with your latest confirmed payments.
            </span>
            <button
              type="button"
              onClick={handleSyncCarryForward}
              disabled={syncingCarryForward}
              className="shrink-0 rounded bg-danger px-2.5 py-1 text-xs font-semibold text-paper transition hover:opacity-90 disabled:opacity-50"
            >
              {syncingCarryForward ? "Syncing\u2026" : "Sync carried-forward due"}
            </button>
          </div>
        )}

        {syncError && <p className="mt-2 text-xs text-danger">{syncError}</p>}
        {downloadError && <p className="mt-2 text-xs text-danger">{downloadError}</p>}

        {/* Stacked mobile cards (zero horizontal scroll on narrow phones) */}
        <div className="mt-4 space-y-3 md:hidden">
          {data.quarters.map((q) => {
            const meta = QUARTER_DATES[q.quarter - 1] ?? QUARTER_DATES[0];
            if (!q.has_calculation || !q.calculation_id) {
              return (
                <div
                  key={q.quarter}
                  className="rounded border border-line/70 bg-paper/40 p-3 font-mono text-xs opacity-60"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-ink">{q.quarter_label || `Q${q.quarter}`}</span>
                    <span className="text-ink-faint">Not yet calculated</span>
                  </div>
                  <div className="mt-1 text-[11px] text-ink-faint">
                    Ret {meta.returnShort} {"\u00B7"} Pay {q.due_date || meta.short}
                  </div>
                </div>
              );
            }

            const v = computeRowView(q);
            const isSaving = savingCalcId === v.calcId;
            const isSaved = savedCalcId === v.calcId;
            const usdInputBox = (
              <label className="flex items-center justify-between gap-2 rounded border border-line bg-paper px-2.5 py-1.5">
                <span className="text-[11px] text-ink-faint">USD paid</span>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  aria-label={`${q.quarter_label || `Q${q.quarter}`} USD paid`}
                  placeholder="0.00"
                  value={v.draft.usd}
                  onChange={(e) => updateDraft(v.calcId, "usd", e.target.value)}
                  className="w-28 bg-transparent text-right font-mono text-xs tabular-nums text-ink outline-none"
                />
              </label>
            );
            const zigInputBox = !v.isNotice58 && (
              <label className="flex items-center justify-between gap-2 rounded border border-line bg-paper px-2.5 py-1.5">
                <span className="text-[11px] text-ink-faint">ZiG paid</span>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  aria-label={`${q.quarter_label || `Q${q.quarter}`} ZiG paid`}
                  placeholder="0.00"
                  value={v.draft.zig}
                  onChange={(e) => updateDraft(v.calcId, "zig", e.target.value)}
                  className="w-28 bg-transparent text-right font-mono text-xs tabular-nums text-ink outline-none"
                />
              </label>
            );

            return (
              <div
                key={q.quarter}
                className="space-y-3 rounded border border-line bg-paper/40 p-3 font-mono text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 pb-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-ink">
                      {q.quarter_label || `Q${q.quarter}`}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${v.statusBadge.className}`}
                    >
                      {v.statusBadge.label}
                    </span>
                  </div>
                  <span className="text-[11px] text-ink-faint">
                    {v.isNotice58 || q.cumulative_percentage === 0
                      ? "Fixed"
                      : q.cumulative_percentage !== null
                        ? `${percent(q.cumulative_percentage)} cum.`
                        : "\u2014"}
                  </span>
                </div>

                <div className="flex flex-wrap justify-between gap-2 text-[11px] text-ink-faint">
                  <span>Ret {meta.returnShort} {"\u00B7"} Pay {q.due_date || meta.short}</span>
                  <span>
                    {v.isNotice58 ? "Cum fixed:" : "Cum req:"}{" "}
                    {moneyOrDash(q.required_cumulative_tax_usd, "USD")}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 rounded border border-line/60 bg-surface px-2.5 py-2 tabular-nums">
                  <div>
                    <div className="text-[10px] text-ink-faint">NET DUE</div>
                    <div className="mt-0.5 font-semibold text-ink">{moneyOrDash(q.net_due_usd, "USD")}</div>
                    {!v.isNotice58 && (
                      <div className="text-ink-faint">{moneyOrDash(q.net_due_zig, "ZIG")}</div>
                    )}
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-ink-faint">BALANCE</div>
                    {v.recon.status === "nil_settled" ? (
                      <div className="mt-0.5 font-semibold text-seal">Nil {"\u00B7"} no tax due</div>
                    ) : v.remUsd <= 0.01 && v.remZig <= 0.01 && v.recon.confirmed ? (
                      <div className="mt-0.5 font-semibold text-seal">Paid in full</div>
                    ) : (
                      <>
                        <div className={v.remUsd > 0.01 ? "mt-0.5 font-semibold text-danger" : "mt-0.5 text-seal"}>
                          {money(v.remUsd, "USD")}
                        </div>
                        {!v.isNotice58 && (
                          <div className={v.remZig > 0.01 ? "text-danger" : "text-ink-faint"}>
                            {money(v.remZig, "ZIG")}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  {v.zigOnlyQuarter ? (
                    <>
                      {zigInputBox}
                      {usdInputBox}
                    </>
                  ) : (
                    <>
                      {usdInputBox}
                      {zigInputBox}
                    </>
                  )}
                  {v.isNotice58 && (
                    <div className="text-[10px] text-ink-faint">USD only (Notice 58)</div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => saveQuarterPayment(q)}
                      disabled={isSaving}
                      className={`rounded px-2.5 py-1.5 text-[11px] font-semibold transition ${
                        v.isDirty || (!v.recon.confirmed && !v.recon.noTaxDue)
                          ? "bg-ink text-paper hover:bg-seal hover:text-paper"
                          : "border border-line bg-surface-2 text-ink-soft hover:border-ink hover:text-ink"
                      } disabled:opacity-50`}
                    >
                      {isSaving
                        ? "Saving..."
                        : v.recon.confirmed
                          ? "Save"
                          : v.recon.noTaxDue
                            ? "Confirm nil"
                            : "Record payment"}
                    </button>
                    {!v.recon.noTaxDue && (
                      <button
                        type="button"
                        onClick={() => fillQuarterDue(q)}
                        className="text-[11px] font-medium text-brass hover:underline"
                      >
                        Fill due
                      </button>
                    )}
                  </div>
                  {isSaved && !isSaving && (
                    <span className="text-[11px] font-medium text-seal">Saved</span>
                  )}
                </div>
                {rowError[v.calcId] && (
                  <p className="text-[11px] text-danger">{rowError[v.calcId]}</p>
                )}
              </div>
            );
          })}
        </div>

        {/* Desktop table */}
        <div className="mt-4 hidden overflow-x-auto md:block">
          <table className="w-full min-w-[680px] border-collapse text-sm">
            <caption className="sr-only">Quarter-by-quarter provisional tax reconciliation for {taxYear}, including amounts due, actual payments and remaining balances.</caption>
            <thead>
              <tr className="border-b border-line text-left font-mono text-[10px] tracking-wide text-ink-faint">
                <th className="py-2 pr-3 font-medium">QUARTER</th>
                <th className="py-2 pr-3 font-medium">DUE</th>
                <th className="py-2 pr-3 text-right font-medium">CUM%</th>
                <th className="py-2 pr-3 text-right font-medium">NET DUE</th>
                <th className="py-2 px-3 font-medium">WHAT YOU PAID</th>
                <th className="py-2 pl-3 text-right font-medium">BALANCE</th>
              </tr>
            </thead>
            <tbody>
              {data.quarters.map((q) => {
                const meta = QUARTER_DATES[q.quarter - 1] ?? QUARTER_DATES[0];
                if (!q.has_calculation || !q.calculation_id) {
                  return (
                    <tr
                      key={q.quarter}
                      className="border-b border-line/60 font-mono text-xs opacity-50 last:border-b-0"
                    >
                      <td className="py-3 pr-3 font-semibold text-ink">{q.quarter_label || `Q${q.quarter}`}</td>
                      <td className="py-3 pr-3 text-ink-faint">
                        <div>Ret {meta.returnShort}</div>
                        <div>Pay {q.due_date || meta.short}</div>
                      </td>
                      <td className="py-3 pr-3 text-right text-ink-faint">{"\u2014"}</td>
                      <td className="py-3 pr-3 text-right text-ink-faint">{"\u2014"}</td>
                      <td className="py-3 px-3 text-ink-faint">Not yet calculated</td>
                      <td className="py-3 pl-3 text-right text-ink-faint">{"\u2014"}</td>
                    </tr>
                  );
                }

                const v = computeRowView(q);
                const isSaving = savingCalcId === v.calcId;
                const isSaved = savedCalcId === v.calcId;

                const usdInputInline = (
                  <label className="flex items-center gap-1">
                    <span className="text-[10px] text-ink-faint">USD</span>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      aria-label={`${q.quarter_label || `Q${q.quarter}`} USD paid`}
                      placeholder="0.00"
                      value={v.draft.usd}
                      onChange={(e) => updateDraft(v.calcId, "usd", e.target.value)}
                      className="w-24 rounded border border-line bg-paper px-2 py-1 text-right font-mono text-xs tabular-nums text-ink outline-none focus:border-seal"
                    />
                  </label>
                );

                const zigInputInline = !v.isNotice58 && (
                  <label className="flex items-center gap-1">
                    <span className="text-[10px] text-ink-faint">ZiG</span>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      aria-label={`${q.quarter_label || `Q${q.quarter}`} ZiG paid`}
                      placeholder="0.00"
                      value={v.draft.zig}
                      onChange={(e) => updateDraft(v.calcId, "zig", e.target.value)}
                      className="w-24 rounded border border-line bg-paper px-2 py-1 text-right font-mono text-xs tabular-nums text-ink outline-none focus:border-seal"
                    />
                  </label>
                );

                return (
                  <tr
                    key={q.quarter}
                    className="border-b border-line/60 align-top font-mono text-xs last:border-b-0"
                  >
                    <td className="py-3 pr-3 font-semibold text-ink">
                      <div>{q.quarter_label || `Q${q.quarter}`}</div>
                      <span
                        className={`mt-1 inline-block rounded px-1.5 py-0.5 text-[10px] font-medium ${v.statusBadge.className}`}
                      >
                        {v.statusBadge.label}
                      </span>
                    </td>
                    <td className="py-3 pr-3 text-ink-faint">
                      <div className="text-ink-soft">Ret {meta.returnShort}</div>
                      <div>Pay {q.due_date || meta.short}</div>
                    </td>
                    <td className="py-3 pr-3 text-right text-ink-faint">
                      {v.isNotice58 || q.cumulative_percentage === 0
                        ? "Fixed"
                        : q.cumulative_percentage !== null
                          ? percent(q.cumulative_percentage)
                          : "\u2014"}
                    </td>
                    <td className="py-3 pr-3 text-right tabular-nums">
                      <div className="font-semibold text-ink">{moneyOrDash(q.net_due_usd, "USD")}</div>
                      {!v.isNotice58 && (
                        <div className="text-ink-faint">{moneyOrDash(q.net_due_zig, "ZIG")}</div>
                      )}
                      <div className="mt-1 text-[10px] text-ink-faint">
                        {v.isNotice58 ? "Cum fixed:" : "Cum req:"}{" "}
                        {moneyOrDash(q.required_cumulative_tax_usd, "USD")}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {v.zigOnlyQuarter ? (
                          <>
                            {zigInputInline}
                            {usdInputInline}
                          </>
                        ) : (
                          <>
                            {usdInputInline}
                            {v.isNotice58 ? (
                              <span className="rounded border border-line bg-surface-2 px-2 py-1 text-[10px] text-ink-faint">
                                USD only (Notice 58)
                              </span>
                            ) : (
                              zigInputInline
                            )}
                          </>
                        )}
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => saveQuarterPayment(q)}
                          disabled={isSaving}
                          className={`rounded px-2 py-1 text-[11px] font-semibold transition ${
                            v.isDirty || (!v.recon.confirmed && !v.recon.noTaxDue)
                              ? "bg-ink text-paper hover:bg-seal hover:text-paper"
                              : "border border-line bg-surface-2 text-ink-soft hover:border-ink hover:text-ink"
                          } disabled:opacity-50`}
                        >
                          {isSaving
                            ? "Saving..."
                            : v.recon.confirmed
                              ? "Save"
                              : v.recon.noTaxDue
                                ? "Confirm nil"
                                : "Record payment"}
                        </button>
                        {!v.recon.noTaxDue && (
                          <button
                            type="button"
                            onClick={() => fillQuarterDue(q)}
                            className="text-[11px] font-medium text-brass hover:underline"
                          >
                            Fill due
                          </button>
                        )}
                        {isSaved && !isSaving && (
                          <span className="text-[11px] font-medium text-seal">Saved</span>
                        )}
                      </div>
                      {rowError[v.calcId] && (
                        <p className="mt-1 text-[11px] text-danger">{rowError[v.calcId]}</p>
                      )}
                    </td>
                    <td className="py-3 pl-3 text-right tabular-nums">
                      {v.recon.status === "nil_settled" ? (
                        <span className="font-semibold text-seal">Nil {"\u00B7"} no tax due</span>
                      ) : v.remUsd <= 0.01 && v.remZig <= 0.01 && v.recon.confirmed ? (
                        <span className="font-semibold text-seal">Paid in full</span>
                      ) : (
                        <>
                          <div className={v.remUsd > 0.01 ? "font-semibold text-danger" : "text-seal"}>
                            {money(v.remUsd, "USD")}
                          </div>
                          {!v.isNotice58 && (
                            <div className={v.remZig > 0.01 ? "text-danger" : "text-ink-faint"}>
                              {money(v.remZig, "ZIG")}
                            </div>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-3 rounded border border-brass/30 bg-paper/80 px-3 py-2 text-[11px] leading-relaxed text-ink-soft">
          <strong className="font-semibold text-ink">Self-reported records:</strong>{" "}
          Totals entered here are user-reported remittances and are not independently verified against a bank, TaRMS, or ZIMRA. Confirmed totals stay in sync with your Overview and reduce later quarters&apos; net payable. Avoid entering the same remittance both here and in the itemised PRN ledger.
        </div>
      </div>
    </div>
  );
}