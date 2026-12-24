"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { AuthGuard } from "@/components/AuthGuard";
import { TopBar } from "@/components/TopBar";
import { PageBreadcrumb } from "@/components/PageBreadcrumb";
import { ResultsPanel } from "@/components/ResultsPanel";
import { PaymentTracker } from "@/components/PaymentTracker";
import { NextPaymentDue } from "@/components/NextPaymentDue";
import { QuarterStrip } from "@/components/QuarterStrip";
import { ReconciliationPanel } from "@/components/ReconciliationPanel";
import { EditBusinessModal } from "@/components/EditBusinessModal";
import { downloadTaxSummaryPdf } from "@/lib/generatePdf";
import { Button, Card, ChevronDown, ErrorNote, Eyebrow, TrashIcon } from "@/components/ui";
import { api, extractApiErrorMessage } from "@/lib/api";
import { extractTaxYears } from "@/lib/bankingWorkspace";
import { SPECIAL_CASE_SHORT_LABELS, TAXPAYER_CATEGORY_SHORT_LABELS } from "@/lib/businessProfile";
import { formatDateTime, money } from "@/lib/format";
import {
  buildRecalculationCreatePayload,
  findStaleCarryForwardQuartersFromCalculations,
} from "@/lib/qpdPreview";
import { groupCalculationsByYear, latestTaxYear } from "@/lib/qpdStatus";
import { Business, QpdCalculationOut } from "@/lib/types";
import {
  emptyWorkingPaperMeta,
  hasWorkingPaperMeta,
  loadWorkingPaperMeta,
  saveWorkingPaperMeta,
  workingPaperMetaFromBusiness,
  workingPaperMetaToBusinessPatch,
  type WorkingPaperMeta,
} from "@/lib/workingPaperMeta";

// This page used to also hold the "New QPD calculation" wizard, with
// results squeezed into a sticky column beside it. That form now lives at
// /dashboard/[businessId]/new as its own page. This page is Overview only:
// current status at a glance, full-width results, and history. Nothing
// here scrolls past a single screen on a normal laptop viewport.
function BusinessContent({ businessId }: { businessId: string }) {
  const [business, setBusiness] = useState<Business | null>(
    () => api.peekBusiness(businessId) ?? null
  );
  const [calculations, setCalculations] = useState<QpdCalculationOut[]>(
    () => api.peekCalculations(businessId) ?? []
  );
  const [selected, setSelected] = useState<QpdCalculationOut | null>(
    () => (api.peekCalculations(businessId) ?? [])[0] ?? null
  );
  const [error, setError] = useState("");
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedView = searchParams.get("view");
  const tab: "overview" | "reconciliation" | "history" =
    requestedView === "reconciliation" || requestedView === "history" ? requestedView : "overview";

  function setTab(nextTab: "overview" | "reconciliation" | "history") {
    const params = new URLSearchParams(searchParams.toString());
    if (nextTab === "overview") params.delete("view");
    else params.set("view", nextTab);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  const [expandedYears, setExpandedYears] = useState<Set<number>>(() => {
    const cachedCalcs = api.peekCalculations(businessId) ?? [];
    const yr = latestTaxYear(cachedCalcs);
    return yr !== null ? new Set([yr]) : new Set();
  });
  const yearsInitialized = useRef((api.peekCalculations(businessId) ?? []).length > 0);
  const [confirmingDeleteCalcId, setConfirmingDeleteCalcId] = useState<string | null>(null);
  const [deletingCalcId, setDeletingCalcId] = useState<string | null>(null);
  const [confirmingVoidCalcId, setConfirmingVoidCalcId] = useState<string | null>(null);
  const [voidingCalcId, setVoidingCalcId] = useState<string | null>(null);
  const [historyStatusFilter, setHistoryStatusFilter] = useState<"all" | "active" | "superseded" | "voided">("all");
  const [historyQuarterFilter, setHistoryQuarterFilter] = useState<number | "all">("all");
  const [downloadingExcel, setDownloadingExcel] = useState(false);
  const [pdfDownloadMessage, setPdfDownloadMessage] = useState("");
  const [editBusinessOpen, setEditBusinessOpen] = useState(false);
  const [syncingOverviewCarryForward, setSyncingOverviewCarryForward] = useState(false);
  const [overviewSyncError, setOverviewSyncError] = useState("");
  const [wpMeta, setWpMeta] = useState<WorkingPaperMeta>(() => emptyWorkingPaperMeta());
  const [wpMetaOpen, setWpMetaOpen] = useState(false);
  const [wpMetaSaveState, setWpMetaSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const wpMetaSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setWpMeta(loadWorkingPaperMeta(businessId));
    setWpMetaSaveState("idle");
    return () => {
      if (wpMetaSaveTimerRef.current) clearTimeout(wpMetaSaveTimerRef.current);
    };
  }, [businessId]);

  function updateWpMeta<K extends keyof WorkingPaperMeta>(field: K, value: WorkingPaperMeta[K]) {
    const next = { ...wpMeta, [field]: value };
    setWpMeta(next);
    saveWorkingPaperMeta(businessId, next);
    if (wpMetaSaveTimerRef.current) clearTimeout(wpMetaSaveTimerRef.current);
    setWpMetaSaveState("saving");
    wpMetaSaveTimerRef.current = setTimeout(() => {
      api
        .updateBusiness(businessId, workingPaperMetaToBusinessPatch(next))
        .then((updated) => {
          setBusiness(updated);
          setWpMetaSaveState("saved");
        })
        .catch(() => {
          setWpMetaSaveState("error");
        });
    }, 650);
  }

  useEffect(() => {
    let cancelled = false;
    const cachedBiz = api.peekBusiness(businessId);
    const cachedCalcs = api.peekCalculations(businessId);

    setConfirmingDeleteCalcId(null);
    setDeletingCalcId(null);
    setConfirmingVoidCalcId(null);
    setVoidingCalcId(null);
    setError("");

    if (cachedBiz) {
      setBusiness(cachedBiz);
    } else {
      setBusiness(null);
    }

    if (cachedCalcs) {
      setCalculations(cachedCalcs);
      const firstActiveCached =
        cachedCalcs.find((c) => (c.status ?? "active") === "active") ?? cachedCalcs[0] ?? null;
      setSelected((curr) =>
        curr && cachedCalcs.some((c) => c.id === curr.id) ? curr : firstActiveCached
      );
      if (cachedCalcs.length > 0) {
        const latestCachedYear = latestTaxYear(cachedCalcs) ?? cachedCalcs[0].tax_year;
        setExpandedYears(new Set([latestCachedYear]));
        yearsInitialized.current = true;
        void api.getCompliance(businessId, latestCachedYear).catch(() => {});
      } else {
        setExpandedYears(new Set());
        yearsInitialized.current = false;
      }
    } else {
      setCalculations([]);
      setSelected(null);
      setExpandedYears(new Set());
      yearsInitialized.current = false;
    }

    Promise.all([
      api.getBusiness(businessId, { force: Boolean(cachedBiz) }),
      api.listCalculations(businessId, { force: Boolean(cachedCalcs) }),
    ])
      .then(([b, calcs]) => {
        if (cancelled) return;
        setBusiness(b);
        const serverMeta = workingPaperMetaFromBusiness(b);
        if (hasWorkingPaperMeta(serverMeta)) {
          setWpMeta(serverMeta);
          saveWorkingPaperMeta(businessId, serverMeta);
        }
        setCalculations(calcs);
        const firstActive =
          calcs.find((c) => (c.status ?? "active") === "active") ?? calcs[0] ?? null;
        setSelected((curr) => {
          if (curr) {
            const match = calcs.find((c) => c.id === curr.id);
            if (match) return match;
          }
          return firstActive;
        });
        if (!yearsInitialized.current && calcs.length > 0) {
          setExpandedYears(new Set([latestTaxYear(calcs) ?? calcs[0].tax_year]));
          yearsInitialized.current = true;
        }
        if (calcs.length > 0) {
          for (const yr of extractTaxYears(calcs).slice(0, 3)) {
            void api.getCompliance(businessId, yr).catch(() => {});
          }
        }
      })
      .catch(() => {
        if (!cancelled && !cachedBiz) {
          setError("Couldn't load this business.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [businessId]);

  const filteredHistoryCalculations = useMemo(() => {
    return calculations.filter((c) => {
      const status = c.status ?? "active";
      if (historyStatusFilter !== "all" && status !== historyStatusFilter) return false;
      if (historyQuarterFilter !== "all" && c.quarter !== historyQuarterFilter) return false;
      return true;
    });
  }, [calculations, historyStatusFilter, historyQuarterFilter]);

  const groupedCalculations = useMemo(
    () => groupCalculationsByYear(filteredHistoryCalculations),
    [filteredHistoryCalculations]
  );

  const overviewStaleQuarters = useMemo(
    () =>
      selected
        ? findStaleCarryForwardQuartersFromCalculations(calculations, selected.tax_year)
        : [],
    [calculations, selected]
  );

  const taxYears = useMemo(() => extractTaxYears(calculations), [calculations]);
  const latestCalculationId =
    calculations.find((c) => (c.status ?? "active") === "active")?.id ?? calculations[0]?.id ?? null;

  function selectTaxYear(year: number) {
    const match =
      calculations.find((c) => c.tax_year === year && (c.status ?? "active") === "active") ??
      calculations.find((c) => c.tax_year === year);
    if (!match) return;
    setSelected(match);
    setExpandedYears((prev) => new Set(prev).add(year));
    void api.getCompliance(businessId, year).catch(() => {});
  }

  function toggleYear(year: number) {
    setExpandedYears((prev) => {
      const next = new Set(prev);
      if (next.has(year)) next.delete(year);
      else next.add(year);
      return next;
    });
  }

  async function onDeleteCalculation(calc: QpdCalculationOut) {
    setDeletingCalcId(calc.id);
    setError("");
    try {
      await api.deleteCalculation(businessId, calc.id);
      setCalculations((prev) => {
        const next = prev.filter((c) => c.id !== calc.id);
        if (selected?.id === calc.id) setSelected(next[0] ?? null);
        return next;
      });
      setConfirmingDeleteCalcId(null);
    } catch (err) {
      setError(extractApiErrorMessage(err, "Couldn't delete that calculation. Try again in a moment."));
    } finally {
      setDeletingCalcId(null);
    }
  }

  async function onVoidCalculation(calc: QpdCalculationOut) {
    setVoidingCalcId(calc.id);
    setError("");
    try {
      const updated = await api.voidCalculation(businessId, calc.id);
      setCalculations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setSelected((curr) => (curr?.id === updated.id ? updated : curr));
      setConfirmingVoidCalcId(null);
    } catch (err) {
      setError(extractApiErrorMessage(err, "Couldn't void that calculation. Try again in a moment."));
    } finally {
      setVoidingCalcId(null);
    }
  }

  // Confirms what was ACTUALLY remitted to ZIMRA for a given calculation -
  // shared by both the Overview inline PaymentTracker and ReconciliationPanel
  // so both views stay in sync immediately and later quarters net against it.
  async function onConfirmPaymentForCalc(
    calcId: string,
    actualUsdPaid: number,
    actualZigPaid: number
  ) {
    const updated = await api.confirmActualPayment(businessId, calcId, {
      actual_usd_paid: actualUsdPaid,
      actual_zig_paid: actualZigPaid,
    });
    setSelected((curr) => (curr?.id === updated.id ? updated : curr));
    setCalculations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
  }

  async function onConfirmPayment(actualUsdPaid: number, actualZigPaid: number) {
    if (!selected) return;
    await onConfirmPaymentForCalc(selected.id, actualUsdPaid, actualZigPaid);
  }

  function onCalculationPaymentUpdated(updated: QpdCalculationOut) {
    setSelected((curr) => (curr?.id === updated.id ? updated : curr));
    setCalculations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
  }

  async function handleSyncOverviewCarryForward() {
    if (!selected || overviewStaleQuarters.length === 0) return;
    setSyncingOverviewCarryForward(true);
    setOverviewSyncError("");
    try {
      const currentCalcs = await api.listCalculations(businessId, { force: true });
      const latestInYear = new Map<number, QpdCalculationOut>();
      for (const c of currentCalcs) {
        if (c.tax_year !== selected.tax_year || (c.status ?? "active") !== "active") continue;
        const cur = latestInYear.get(c.quarter);
        if (!cur || Date.parse(c.created_at) > Date.parse(cur.created_at)) {
          latestInYear.set(c.quarter, c);
        }
      }
      for (const quarterNum of overviewStaleQuarters) {
        const existingCalc = latestInYear.get(quarterNum);
        if (!existingCalc) continue;
        const payload = buildRecalculationCreatePayload(existingCalc);
        const created = await api.createCalculation(businessId, payload);
        if (created.payment_confirmed_at === null && existingCalc.payment_confirmed_at !== null) {
          await api.confirmActualPayment(businessId, created.id, {
            actual_usd_paid: existingCalc.actual_usd_paid ?? 0,
            actual_zig_paid: existingCalc.actual_zig_paid ?? 0,
          });
        }
        latestInYear.set(quarterNum, created);
      }
      const refreshedCalcs = await api.listCalculations(businessId, { force: true });
      void api.getCompliance(businessId, selected.tax_year, { force: true }).catch(() => {});
      setCalculations(refreshedCalcs);
      setSelected((curr) =>
        curr
          ? (refreshedCalcs.find(
              (c) =>
                c.tax_year === curr.tax_year &&
                c.quarter === curr.quarter &&
                (c.status ?? "active") === "active"
            ) ??
            refreshedCalcs[0] ??
            null)
          : (refreshedCalcs[0] ?? null)
      );
    } catch (err) {
      setOverviewSyncError(
        extractApiErrorMessage(err, "Couldn't sync carried-forward quarters.")
      );
    } finally {
      setSyncingOverviewCarryForward(false);
    }
  }

  function handleDownloadOverviewPdf() {
    if (!business || !selected) return;
    setError("");
    setPdfDownloadMessage("");
    try {
      downloadTaxSummaryPdf(business, selected, wpMeta);
      setPdfDownloadMessage("PDF download requested. Check your browser downloads.");
    } catch (err) {
      setError(extractApiErrorMessage(err, "Couldn't generate the QPD summary PDF."));
    }
  }

  async function handleDownloadOverviewExcel() {
    if (!selected) return;
    setDownloadingExcel(true);
    setError("");
    try {
      await api.downloadWorkingPapersExcel(businessId, selected.tax_year, wpMeta);
    } catch (err) {
      setError(extractApiErrorMessage(err, "Couldn't download working papers."));
    } finally {
      setDownloadingExcel(false);
    }
  }

  if (!business) {
    return (
      <main className="min-h-screen bg-paper">
        <TopBar />
        <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
          <ErrorNote>{error}</ErrorNote>
          {!error && (
            <div className="space-y-6">
              <div className="h-4 w-44 animate-pulse rounded bg-surface-2" />
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="h-11 w-11 animate-pulse rounded-full bg-surface-2" />
                  <div className="space-y-2">
                    <div className="h-3 w-16 animate-pulse rounded bg-surface-2" />
                    <div className="h-7 w-52 animate-pulse rounded bg-surface-2" />
                  </div>
                </div>
                <div className="h-9 w-28 animate-pulse rounded border border-line bg-surface" />
              </div>
              <div className="flex gap-6 border-b border-line pb-2.5">
                <div className="h-4 w-16 animate-pulse rounded bg-surface-2" />
                <div className="h-4 w-24 animate-pulse rounded bg-surface-2" />
                <div className="h-4 w-14 animate-pulse rounded bg-surface-2" />
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[0, 1, 2, 3].map((idx) => (
                  <div key={idx} className="h-24 animate-pulse rounded-md border border-line bg-surface" />
                ))}
              </div>
              <div className="h-64 animate-pulse rounded-lg border border-line bg-surface" />
            </div>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-paper">
      <TopBar />
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
        <PageBreadcrumb
          backHref="/dashboard"
          backLabel="All businesses"
          trail={[
            { label: "Dashboard", href: "/dashboard" },
            { label: business.name },
          ]}
        />
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-seal font-mono text-base font-semibold text-paper">
              {business.name
                .split(/\s+/)
                .filter(Boolean)
                .slice(0, 2)
                .map((w) => w[0]?.toUpperCase())
                .join("") || "?"}
            </span>
            <div>
              <Eyebrow>Business</Eyebrow>
              <h1 className="mt-0.5 font-display text-2xl text-ink sm:text-3xl">{business.name}</h1>
            </div>
          </div>
          {/* No standing "New calculation" button here any more - each
              quarter card in the strip below is the entry point: an
              uncalculated quarter links straight into the form scoped to
              it, and a calculated one shows its result with an explicit
              delete-to-recalculate action, rather than always offering a
              button that could silently duplicate an already-run quarter. */}
          <Button
            type="button"
            variant="secondary"
            onClick={() => setEditBusinessOpen(true)}
            className="h-9 shrink-0 whitespace-nowrap px-3 text-xs sm:text-sm"
          >
            Edit defaults
          </Button>
        </div>
        <p className="mt-2 text-xs text-ink-faint sm:text-sm">
          {TAXPAYER_CATEGORY_SHORT_LABELS[business.taxpayer_category ?? "company_or_trust"]}
          {SPECIAL_CASE_SHORT_LABELS[business.special_qpd_case ?? "standard"]
            ? ` · ${SPECIAL_CASE_SHORT_LABELS[business.special_qpd_case ?? "standard"]}`
            : ""}
          {" · "}
          <span className="font-mono tabular-nums">ZiG {business.default_exchange_rate} / USD</span>
          {business.special_qpd_case === "notice58_unregistered_trade"
            ? " · Fixed USD per QPD"
            : ` · ${Number((business.default_tax_rate * 100).toFixed(2))}% tax + ${Number((business.default_aids_levy_rate * 100).toFixed(2))}% AIDS levy`}
          {wpMeta.tinNumber ? (
            <>
              {" · TIN "}
              <span className="font-mono">{wpMeta.tinNumber}</span>
            </>
          ) : null}
          {wpMeta.clientRef ? (
            <>
              {" · Ref "}
              <span className="font-mono">{wpMeta.clientRef}</span>
            </>
          ) : null}
        </p>

        <EditBusinessModal
          business={business}
          open={editBusinessOpen}
          onClose={() => setEditBusinessOpen(false)}
          onSaved={(updated) => setBusiness(updated)}
        />

        <ErrorNote>{error}</ErrorNote>

        {selected ? (
          <>
            <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-b border-line">
              <div role="tablist" aria-label="Business views" className="flex max-w-full gap-6 overflow-x-auto scrollbar-thin">
                {(
                  [
                    { id: "overview", label: "Overview" },
                    { id: "reconciliation", label: "Reconciliation" },
                    { id: "history", label: "History" },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === t.id}
                    onClick={() => setTab(t.id)}
                    className={`-mb-px inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 pb-2.5 text-sm font-medium transition duration-150 ${
                      tab === t.id
                        ? "border-seal text-ink"
                        : "border-transparent text-ink-faint hover:text-ink-soft"
                    }`}
                  >
                    <span>{t.label}</span>
                    {t.id === "history" && calculations.length > 0 && (
                      <span className="font-mono text-xs text-ink-faint">
                        {calculations.length}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {taxYears.length > 0 && (
                <div className="flex items-center gap-2 pb-2">
                  <span className="text-xs font-medium text-ink-faint">Tax year</span>
                  <div
                    role="group"
                    aria-label="Switch tax year"
                    className="inline-flex items-center gap-1 rounded-md border border-line bg-surface p-0.5"
                  >
                    {taxYears.map((year) => {
                      const active = selected.tax_year === year;
                      return (
                        <button
                          key={year}
                          type="button"
                          aria-pressed={active}
                          onMouseEnter={() => {
                            void api.getCompliance(businessId, year).catch(() => {});
                          }}
                          onClick={() => selectTaxYear(year)}
                          className={`rounded px-2.5 py-1 font-mono text-xs tabular-nums transition duration-150 ${
                            active
                              ? "bg-seal font-semibold text-paper"
                              : "text-ink-soft hover:bg-paper hover:text-ink"
                          }`}
                        >
                          {year}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {tab === "overview" && (
              <div className="mt-6 space-y-6">
                <NextPaymentDue calculations={calculations} taxYear={selected.tax_year} />
                {overviewStaleQuarters.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
                    <span>
                      Prior-quarter payments changed after{" "}
                      {overviewStaleQuarters.map((q) => `QPD${q}`).join(", ")}{" "}
                      {overviewStaleQuarters.length === 1 ? "was" : "were"} calculated. Sync to
                      recalculate carried-forward net due with your latest confirmed payments.
                    </span>
                    <button
                      type="button"
                      onClick={handleSyncOverviewCarryForward}
                      disabled={syncingOverviewCarryForward}
                      className="shrink-0 rounded bg-danger px-2.5 py-1 text-xs font-semibold text-paper transition hover:bg-danger/90 disabled:opacity-50"
                    >
                      {syncingOverviewCarryForward ? "Syncing\u2026" : "Sync carried-forward due"}
                    </button>
                  </div>
                )}
                {overviewSyncError && <p className="text-xs text-danger">{overviewSyncError}</p>}
                <QuarterStrip
                  businessId={businessId}
                  calculations={calculations}
                  selected={selected}
                  onSelectQuarter={setSelected}
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Eyebrow>Results · {selected.quarter_label}</Eyebrow>
                    {(selected.status ?? "active") !== "active" && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-faint">
                        <span className="h-1.5 w-1.5 rounded-full bg-ink-faint/60" />
                        {(selected.status ?? "active") === "voided" ? "Voided" : "Superseded"}
                      </span>
                    )}
                  </div>
                  <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                    <Link
                      href={`/dashboard/${businessId}/new?taxYear=${selected.tax_year}&quarter=${selected.quarter}&revise=1`}
                      onMouseEnter={() => {
                        void api.getMonthlyIncome(businessId, selected.tax_year).catch(() => {});
                      }}
                      className="inline-flex h-9 items-center justify-center rounded border border-line bg-surface px-3.5 text-sm font-semibold text-ink transition duration-150 hover:border-seal hover:bg-seal-soft"
                    >
                      Revise QPD
                    </Link>
                    <Button
                      variant="secondary"
                      type="button"
                      onClick={handleDownloadOverviewPdf}
                      aria-label={`Download QPD${selected.quarter} quarter summary as PDF`}
                    >
                      QPD summary (PDF)
                    </Button>
                    <Button
                      variant="secondary"
                      type="button"
                      onClick={handleDownloadOverviewExcel}
                      disabled={downloadingExcel}
                    >
                      {downloadingExcel ? "Preparing\u2026" : "Annual working papers (Excel)"}
                    </Button>
                    <button
                      type="button"
                      onClick={() => setWpMetaOpen((o) => !o)}
                      aria-expanded={wpMetaOpen}
                      className="px-2 py-1.5 text-xs font-medium text-ink-faint transition hover:text-ink"
                    >
                      {wpMetaOpen
                        ? "Hide export details"
                        : hasWorkingPaperMeta(wpMeta)
                          ? "Edit export details"
                          : "Letterhead & sign-off"}
                    </button>
                    {pdfDownloadMessage && (
                      <p role="status" className="basis-full text-xs text-ink-faint">
                        {pdfDownloadMessage}
                      </p>
                    )}
                    {(selected.status ?? "active") === "active" &&
                      (selected.payment_confirmed_at !== null || (selected.payments?.length ?? 0) > 0) ? (
                      confirmingVoidCalcId === selected.id ? (
                        <div className="flex items-center gap-2 rounded-md bg-zig-soft px-2.5 py-1.5">
                          <span className="text-xs text-ink">Void this calculation?</span>
                          <button
                            type="button"
                            onClick={() => onVoidCalculation(selected)}
                            disabled={voidingCalcId === selected.id}
                            className="rounded-md bg-ink px-2 py-1 text-xs font-semibold text-paper disabled:opacity-50"
                          >
                            {voidingCalcId === selected.id ? "Voiding\u2026" : "Yes, void"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmingVoidCalcId(null)}
                            className="rounded-md border border-line px-2 py-1 text-xs text-ink-soft"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmingVoidCalcId(selected.id)}
                          className="rounded-md border border-line px-3 py-1.5 text-sm text-ink-faint transition duration-150 hover:border-zig/50 hover:bg-zig-soft hover:text-ink"
                        >
                          Void
                        </button>
                      )
                    ) : (selected.status ?? "active") === "active" ? (
                      confirmingDeleteCalcId === selected.id ? (
                        <div className="flex items-center gap-2 rounded-md bg-danger-soft px-2.5 py-1.5">
                          <span className="text-xs text-danger">Delete this calculation?</span>
                          <button
                            type="button"
                            onClick={() => onDeleteCalculation(selected)}
                            disabled={deletingCalcId === selected.id}
                            className="rounded-md bg-danger px-2 py-1 text-xs font-semibold text-paper disabled:opacity-50"
                          >
                            {deletingCalcId === selected.id ? "Deleting…" : "Yes"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmingDeleteCalcId(null)}
                            className="rounded-md border border-line px-2 py-1 text-xs text-ink-soft"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmingDeleteCalcId(selected.id)}
                          className="rounded-md border border-line px-3 py-1.5 text-sm text-ink-faint transition duration-150 hover:border-danger/40 hover:bg-danger-soft hover:text-danger"
                        >
                          Delete
                        </button>
                      )
                    ) : null}
                  </div>
                </div>
                {wpMetaOpen && (
                  <div className="border-y border-line bg-paper/55 px-4 py-3.5 sm:px-5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-xs font-semibold text-ink">
                        Working paper letterhead &amp; sign-off (optional)
                      </p>
                      <p className="text-[11px] text-ink-faint">
                        {wpMetaSaveState === "saving"
                          ? "Saving to your account..."
                          : wpMetaSaveState === "saved"
                            ? "Saved to your account · added to PDF and Excel exports."
                            : wpMetaSaveState === "error"
                              ? "Saved in this browser (account sync failed) · added to exports."
                              : "Saved to your account and browser · added to PDF and Excel exports."}
                      </p>
                    </div>
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-ink-soft">Practice / firm</span>
                        <input
                          type="text"
                          value={wpMeta.firmName}
                          onChange={(e) => updateWpMeta("firmName", e.target.value)}
                          placeholder="e.g. Moyo & Ncube CA"
                          className="w-full rounded border border-line bg-surface px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-faint/60 focus:border-seal focus:outline-none"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-ink-soft">TIN / BP number</span>
                        <input
                          type="text"
                          value={wpMeta.tinNumber}
                          onChange={(e) => updateWpMeta("tinNumber", e.target.value)}
                          placeholder="Optional"
                          className="w-full rounded border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-ink placeholder:font-sans placeholder:text-ink-faint/60 focus:border-seal focus:outline-none"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-ink-soft">Client ref</span>
                        <input
                          type="text"
                          value={wpMeta.clientRef}
                          onChange={(e) => updateWpMeta("clientRef", e.target.value)}
                          placeholder="e.g. BYO-042"
                          className="w-full rounded border border-line bg-surface px-2.5 py-1.5 font-mono text-xs text-ink placeholder:font-sans placeholder:text-ink-faint/60 focus:border-seal focus:outline-none"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-ink-soft">Prepared by</span>
                        <input
                          type="text"
                          value={wpMeta.preparedBy}
                          onChange={(e) => updateWpMeta("preparedBy", e.target.value)}
                          placeholder="Name / initials"
                          className="w-full rounded border border-line bg-surface px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-faint/60 focus:border-seal focus:outline-none"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-ink-soft">Reviewed by</span>
                        <input
                          type="text"
                          value={wpMeta.reviewedBy}
                          onChange={(e) => updateWpMeta("reviewedBy", e.target.value)}
                          placeholder="Name / initials"
                          className="w-full rounded border border-line bg-surface px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-faint/60 focus:border-seal focus:outline-none"
                        />
                      </label>
                    </div>
                  </div>
                )}
                {(selected.status ?? "active") === "superseded" && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-surface-2 px-3.5 py-2 text-xs text-ink-soft">
                    <span>
                      You are viewing a <strong className="text-ink">superseded historical revision</strong>. Later calculations and exports use the active revision.
                    </span>
                    {selected.superseded_by_id && (
                      <button
                        type="button"
                        onClick={() => {
                          const replacement = calculations.find((c) => c.id === selected.superseded_by_id);
                          if (replacement) setSelected(replacement);
                        }}
                        className="font-semibold text-seal hover:underline"
                      >
                        View active revision &rarr;
                      </button>
                    )}
                  </div>
                )}
                {(selected.status ?? "active") === "voided" && (() => {
                  const activeReplacement = calculations.find(
                    (c) =>
                      c.tax_year === selected.tax_year &&
                      c.quarter === selected.quarter &&
                      (c.status ?? "active") === "active"
                  );
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-danger/35 bg-danger-soft px-3.5 py-2 text-xs text-danger">
                      <span>
                        This calculation was <strong className="font-semibold">voided</strong>
                        {selected.voided_at ? ` on ${selected.voided_at.slice(0, 10)}` : ""}. It is read only, excluded from active compliance totals and exports, and keeps its payment audit trail intact.
                      </span>
                      {activeReplacement && (
                        <button
                          type="button"
                          onClick={() => setSelected(activeReplacement)}
                          className="shrink-0 font-semibold underline underline-offset-2 hover:text-ink"
                        >
                          View active Q{selected.quarter} &rarr;
                        </button>
                      )}
                    </div>
                  );
                })()}
                <ResultsPanel
                  result={selected.result_json}
                  input={selected.input_json}
                  taxYear={selected.tax_year}
                  actualUsdPaid={selected.actual_usd_paid}
                  actualZigPaid={selected.actual_zig_paid}
                  paymentConfirmedAt={selected.payment_confirmed_at}
                  paymentsSlot={
                    <PaymentTracker
                      key={selected.id}
                      calculation={selected}
                      onSubmit={onConfirmPayment}
                      onCalculationUpdated={onCalculationPaymentUpdated}
                    />
                  }
                />
              </div>
            )}

            {tab === "reconciliation" && (
              <div className="mt-6">
                <ReconciliationPanel
                  businessId={businessId}
                  taxYear={selected.tax_year}
                  calculations={calculations}
                  workingPaperMeta={wpMeta}
                  onConfirmPayment={onConfirmPaymentForCalc}
                  onCalculationsSynced={(nextCalcs) => {
                    setCalculations(nextCalcs);
                    setSelected((curr) =>
                      curr
                        ? (nextCalcs.find(
                            (c) => c.tax_year === curr.tax_year && c.quarter === curr.quarter
                          ) ??
                            nextCalcs[0] ??
                            null)
                        : (nextCalcs[0] ?? null)
                    );
                  }}
                />
              </div>
            )}

            {tab === "history" && (
              <Card className="mt-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Eyebrow>History &amp; Revision Audit Trail</Eyebrow>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Filter history by quarter"
                      value={historyQuarterFilter}
                      onChange={(e) =>
                        setHistoryQuarterFilter(e.target.value === "all" ? "all" : Number(e.target.value))
                      }
                      className="rounded border border-line bg-paper px-2 py-1 font-mono text-xs text-ink"
                    >
                      <option value="all">All quarters</option>
                      <option value="1">QPD1</option>
                      <option value="2">QPD2</option>
                      <option value="3">QPD3</option>
                      <option value="4">QPD4</option>
                    </select>
                    <select
                      aria-label="Filter history by revision status"
                      value={historyStatusFilter}
                      onChange={(e) =>
                        setHistoryStatusFilter(
                          e.target.value as "all" | "active" | "superseded" | "voided"
                        )
                      }
                      className="rounded border border-line bg-paper px-2 py-1 font-mono text-xs text-ink"
                    >
                      <option value="all">All statuses</option>
                      <option value="active">Active</option>
                      <option value="superseded">Superseded</option>
                      <option value="voided">Voided</option>
                    </select>
                    {filteredHistoryCalculations.length > 0 && (
                      <span className="font-mono text-xs text-ink-faint">
                        {filteredHistoryCalculations.length}{" "}
                        {filteredHistoryCalculations.length === 1 ? "entry" : "entries"}
                      </span>
                    )}
                  </div>
                </div>

                {filteredHistoryCalculations.length === 0 && (
                  <p className="mt-2 text-sm text-ink-faint">
                    {calculations.length === 0
                      ? "No calculations yet."
                      : "No calculations match the selected quarter or status filter."}
                  </p>
                )}

                <div className="mt-3 space-y-2">
                  {groupedCalculations.map((group) => {
                    const isExpanded = expandedYears.has(group.year);
                    return (
                      <div key={group.year} className="overflow-hidden rounded-md border border-line">
                        <button
                          type="button"
                          onClick={() => toggleYear(group.year)}
                          aria-expanded={isExpanded}
                          className={`flex w-full items-center justify-between px-3 py-2.5 text-left transition duration-150 ${
                            isExpanded ? "bg-usd-soft" : "bg-surface/40 hover:bg-paper/60"
                          }`}
                        >
                          <span className="flex items-center gap-2.5">
                            <span className="font-display text-base text-ink">{group.year}</span>
                            <span className="text-xs text-ink-faint">
                              {group.items.length} {group.items.length === 1 ? "entry" : "entries"}
                            </span>
                          </span>
                          <ChevronDown open={isExpanded} />
                        </button>

                        {isExpanded && (
                          <ul className="divide-y divide-line border-t border-line">
                            {group.items.map((c) => {
                              const isSelected = selected?.id === c.id;
                              const isLatest = c.id === latestCalculationId;
                              const calcStatus = c.status ?? "active";
                              const hasPayments =
                                c.payment_confirmed_at !== null || (c.payments?.length ?? 0) > 0;
                              const hasInferredDate = (c.payments ?? []).some((p) => Boolean(p.is_date_inferred));
                              const hasSection13C =
                                (c.result_json.sports_credit_opening_usd ?? 0) > 0 ||
                                (c.result_json.sports_credit_opening_zig ?? 0) > 0 ||
                                (c.result_json.sports_credit_eligible_usd ?? 0) > 0 ||
                                (c.result_json.sports_credit_eligible_zig ?? 0) > 0 ||
                                (c.result_json.sports_credit_applied_usd ?? 0) > 0 ||
                                (c.result_json.sports_credit_applied_zig ?? 0) > 0 ||
                                (c.result_json.sports_credit_carried_forward_usd ?? 0) > 0 ||
                                (c.result_json.sports_credit_carried_forward_zig ?? 0) > 0 ||
                                (c.result_json.sports_credit_added_to_assessed_loss_usd ?? 0) > 0 ||
                                (c.result_json.sports_credit_added_to_assessed_loss_zig ?? 0) > 0;
                              const ruleModeShort =
                                c.result_json.rule_mode === "notice58_fixed_quarterly"
                                  ? "Notice 58"
                                  : c.result_json.rule_mode === "50_50_basis"
                                    ? "Par. 1A 50:50"
                                    : c.result_json.rule_mode === "currency_of_trade"
                                      ? "Par. 1B Trade"
                                      : c.result_json.rule_mode === "zero_income"
                                        ? "Zero income"
                                        : "";
                              const canDelete = calcStatus === "active" && !hasPayments;
                              const isConfirming = confirmingDeleteCalcId === c.id;
                              const isConfirmingVoid = confirmingVoidCalcId === c.id;
                              const paidUsd = c.payment_confirmed_at ? (c.actual_usd_paid ?? 0) : 0;
                              const paidZig = c.payment_confirmed_at ? (c.actual_zig_paid ?? 0) : 0;
                              const balanceUsd = Math.max(0, c.result_json.net_payable_usd - paidUsd);
                              const balanceZig = Math.max(0, c.result_json.net_payable_zig - paidZig);
                              const noTaxDue = c.result_json.net_payable_usd <= 0.01 && c.result_json.net_payable_zig <= 0.01;
                              const paymentState = noTaxDue
                                ? "Nil \u00B7 no tax due"
                                : !c.payment_confirmed_at
                                  ? "Not recorded"
                                  : balanceUsd <= 0.01 && balanceZig <= 0.01
                                    ? "Paid"
                                    : "Part paid";

                              if (isConfirming) {
                                return (
                                  <li key={c.id}>
                                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-danger-soft px-3 py-2">
                                      <span className="text-xs text-danger">
                                        Delete this calculation? This can&apos;t be undone.
                                      </span>
                                      <div className="flex shrink-0 gap-2">
                                        <button
                                          type="button"
                                          onClick={() => onDeleteCalculation(c)}
                                          disabled={deletingCalcId === c.id}
                                          className="rounded-md bg-danger px-2.5 py-1 text-xs font-semibold text-paper disabled:opacity-50"
                                        >
                                          {deletingCalcId === c.id ? "Deleting…" : "Yes, delete"}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmingDeleteCalcId(null)}
                                          className="rounded-md border border-line px-2.5 py-1 text-xs text-ink-soft"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    </div>
                                  </li>
                                );
                              }

                              if (isConfirmingVoid) {
                                return (
                                  <li key={c.id}>
                                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-zig-soft px-3 py-2">
                                      <span className="text-xs text-ink">
                                        Void this calculation? It stays visible in History with its payment audit trail.
                                      </span>
                                      <div className="flex shrink-0 gap-2">
                                        <button
                                          type="button"
                                          onClick={() => onVoidCalculation(c)}
                                          disabled={voidingCalcId === c.id}
                                          className="rounded-md bg-ink px-2.5 py-1 text-xs font-semibold text-paper disabled:opacity-50"
                                        >
                                          {voidingCalcId === c.id ? "Voiding\u2026" : "Yes, void"}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmingVoidCalcId(null)}
                                          className="rounded-md border border-line px-2.5 py-1 text-xs text-ink-soft"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    </div>
                                  </li>
                                );
                              }

                              return (
                                <li key={c.id}>
                                  <div
                                    className={`flex items-center gap-1 rounded-md text-sm transition duration-150 ${
                                      isSelected ? "bg-usd-soft text-usd" : "text-ink-soft hover:bg-surface-2 hover:text-ink"
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelected(c);
                                        setTab("overview");
                                      }}
                                      className="flex min-w-0 flex-1 items-center justify-between gap-3 px-3 py-2 text-left"
                                    >
                                      <span className="flex min-w-0 flex-col items-start">
                                        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                                          <span className="truncate font-medium text-ink">{c.quarter_label}</span>
                                          <span
                                            title={
                                              calcStatus === "voided" && c.voided_at
                                                ? `Voided on ${c.voided_at.slice(0, 10)}`
                                                : undefined
                                            }
                                            className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                                              calcStatus === "active"
                                                ? "text-seal"
                                                : calcStatus === "superseded"
                                                  ? "text-ink-faint"
                                                  : "text-danger"
                                            }`}
                                          >
                                            <span
                                              className={`h-1.5 w-1.5 rounded-full ${
                                                calcStatus === "active"
                                                  ? "bg-seal"
                                                  : calcStatus === "superseded"
                                                    ? "bg-ink-faint/60"
                                                    : "bg-danger"
                                              }`}
                                            />
                                            {calcStatus === "voided" && c.voided_at
                                              ? `Voided ${c.voided_at.slice(0, 10)}`
                                              : calcStatus === "active"
                                                ? "Active"
                                                : "Superseded"}
                                          </span>
                                          <span className="text-xs text-ink-faint">·</span>
                                          <span
                                            className={`text-xs ${
                                              noTaxDue || paymentState === "Paid"
                                                ? "text-seal"
                                                : paymentState === "Part paid"
                                                  ? "text-zig"
                                                  : "text-ink-faint"
                                            }`}
                                          >
                                            {paymentState}
                                          </span>
                                          {hasInferredDate && (
                                            <span
                                              title="Contains carried or migrated payment entries whose date was inferred. Verify against bank or TaRMS receipts."
                                              className="text-xs text-zig"
                                            >
                                              · Inferred date
                                            </span>
                                          )}
                                          {hasSection13C && (
                                            <span
                                              title="Includes self-reported Section 13C sports credit claims (not verified against SRC, NSSA, or ZIMRA)."
                                              className="text-xs text-brass"
                                            >
                                              · 13C unverified
                                            </span>
                                          )}
                                          {isLatest && (
                                            <span className="text-xs font-medium text-ink-soft">· Latest</span>
                                          )}
                                          {isSelected && (
                                            <span className="text-xs text-usd">· Viewing</span>
                                          )}
                                        </span>
                                        <span className="mt-0.5 text-xs text-ink-faint">
                                          <span className="font-mono">{formatDateTime(c.created_at)}</span>
                                          {ruleModeShort ? ` · ${ruleModeShort}` : ""}
                                          {c.result_json.rule_version ? (
                                            <>
                                              {" · Rule "}
                                              <span className="font-mono">v{c.result_json.rule_version}</span>
                                            </>
                                          ) : null}
                                          {calcStatus === "voided" && c.voided_at
                                            ? ` · Voided ${formatDateTime(c.voided_at) || c.voided_at.slice(0, 10)}`
                                            : ""}
                                        </span>
                                      </span>
                                      <span className="shrink-0 font-mono tabular-nums">
                                        {c.result_json.total_tax_usd <= 0.005 && c.result_json.total_tax_zig > 0.005
                                          ? money(c.result_json.total_tax_zig, "ZIG")
                                          : money(c.result_json.total_tax_usd, "USD")}
                                      </span>
                                    </button>
                                    {canDelete ? (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmingDeleteCalcId(c.id)}
                                        aria-label={`Delete ${c.quarter_label} calculation`}
                                        className="mr-1.5 shrink-0 rounded-md p-1.5 text-ink-faint/60 transition duration-150 hover:bg-danger-soft hover:text-danger"
                                      >
                                        <TrashIcon />
                                      </button>
                                    ) : calcStatus === "active" ? (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmingVoidCalcId(c.id)}
                                        className="mr-1.5 shrink-0 rounded border border-line px-2 py-1 text-[11px] text-ink-faint transition hover:border-zig/40 hover:bg-zig-soft hover:text-ink"
                                      >
                                        Void
                                      </button>
                                    ) : null}
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Card>
            )}
          </>
        ) : (
          <Card className="mt-8">
            <p className="text-sm text-ink-faint">No calculations yet for this business.</p>
            <Link href={`/dashboard/${businessId}/new`} className="mt-3 inline-block">
              <Button variant="primary">Run your first QPD calculation</Button>
            </Link>
          </Card>
        )}
      </div>
    </main>
  );
}

export default function BusinessPage() {
  const params = useParams<{ businessId: string }>();
  const businessId = params.businessId;

  return (
    <AuthGuard>
      <Suspense fallback={null}>
        <BusinessContent businessId={businessId} />
      </Suspense>
    </AuthGuard>
  );
}