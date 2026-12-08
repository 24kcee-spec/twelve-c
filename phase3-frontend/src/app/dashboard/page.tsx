"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AuthGuard } from "@/components/AuthGuard";
import { TopBar } from "@/components/TopBar";
import { OverdueDigest, DigestItem } from "@/components/OverdueDigest";
import { SearchIcon } from "@/components/CommandPalette";
import { Button, Card, ErrorNote, Eyebrow, Field, TrashIcon } from "@/components/ui";
import { api, extractApiErrorMessage } from "@/lib/api";
import {
  computePortfolioSummary,
  filterPortfolioBusinesses,
  getBusinessPortfolioMetrics,
  PortfolioFilter,
} from "@/lib/bankingWorkspace";
import { getBusinessViewHref } from "@/lib/navigation";
import { Business, QpdCalculationOut, SpecialQpdCase, TaxpayerCategory } from "@/lib/types";
import {
  describeBusinessProfileSummary,
  NOTICE58_TRADE_OPTIONS,
  requiresYearsInOperation,
  SPECIAL_QPD_CASE_OPTIONS,
  TAXPAYER_CATEGORY_OPTIONS,
  validateBusinessProfileDraft,
} from "@/lib/businessProfile";
import { money } from "@/lib/format";
import { evaluatedQuarterObligations, latestTaxYear, splitObligations, startOfDay } from "@/lib/qpdStatus";

interface NextDueBadge {
  tone: "danger" | "warn" | "ok";
  label: string;
  amount: string | null;
}

function formatDuePair(usd: number, zig: number, notice58Only: boolean): string {
  if (notice58Only) return `${money(usd, "USD")} (Notice 58)`;
  if (usd <= 0.005 && zig > 0.005) return money(zig, "ZIG");
  if (zig <= 0.005 && usd > 0.005) return money(usd, "USD");
  return `${money(usd, "USD")} / ${money(zig, "ZIG")}`;
}

function nextDueBadge(
  calculations: QpdCalculationOut[] | undefined,
  business?: Pick<Business, "special_qpd_case">
): NextDueBadge | null {
  if (!calculations || calculations.length === 0) return null;
  const today = startOfDay(new Date());
  const metrics = getBusinessPortfolioMetrics(calculations, today);
  const notice58Only = metrics.notice58Only || business?.special_qpd_case === "notice58_unregistered_trade";

  if (metrics.overdueCount > 0) {
    return {
      tone: "danger",
      label:
        metrics.overdueCount === 1
          ? "1 instalment overdue"
          : `${metrics.overdueCount} instalments overdue`,
      amount: formatDuePair(metrics.overdueUsd, metrics.overdueZig, notice58Only),
    };
  }

  const latestYear = latestTaxYear(calculations) ?? calculations[0].tax_year;
  const { upcoming } = splitObligations(evaluatedQuarterObligations(calculations, latestYear), today);

  if (upcoming.length > 0) {
    const next = upcoming[0];
    const days = Math.round((next.dueDate.getTime() - today.getTime()) / 86400000);
    return {
      tone: days <= 14 ? "warn" : "ok",
      label: days === 0 ? "Due today" : `Due in ${days}d`,
      amount: formatDuePair(next.usdBalance, next.zigBalance, notice58Only || next.isNotice58),
    };
  }

  if (metrics.unconfirmedCount > 0) {
    return {
      tone: "warn",
      label:
        metrics.unconfirmedCount === 1
          ? "1 filing awaiting confirmation"
          : `${metrics.unconfirmedCount} filings awaiting confirmation`,
      amount: null,
    };
  }

  return { tone: "ok", label: "All instalments paid", amount: null };
}

const STATUS_DOT: Record<NextDueBadge["tone"], string> = {
  danger: "bg-danger",
  warn: "bg-zig",
  ok: "bg-usd",
};
const STATUS_TEXT: Record<NextDueBadge["tone"], string> = {
  danger: "text-danger font-medium",
  warn: "text-zig",
  ok: "text-usd",
};

const FILTER_OPTIONS: { value: PortfolioFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "attention", label: "Action needed" },
  { value: "overdue", label: "Overdue" },
  { value: "clear", label: "Up to date" },
];

function ChevronRight() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" className="shrink-0 text-ink-faint">
      <path d="M9 6l6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function buildInitialDigestItems(): DigestItem[] {
  const cachedBusinesses = api.peekBusinesses();
  if (!cachedBusinesses) return [];
  return cachedBusinesses.map((business) => ({
    business,
    calculations: api.peekCalculations(business.id) ?? [],
  }));
}

function DashboardContent() {
  const router = useRouter();
  const [businesses, setBusinesses] = useState<Business[] | null>(
    () => api.peekBusinesses() ?? null
  );
  const [digestItems, setDigestItems] = useState<DigestItem[]>(buildInitialDigestItems);
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<PortfolioFilter>("all");

  const [name, setName] = useState("");
  const [showCreateDefaults, setShowCreateDefaults] = useState(false);
  const [defaultExchangeRate, setDefaultExchangeRate] = useState("26.8");
  const [taxpayerCategory, setTaxpayerCategory] = useState<TaxpayerCategory>("company_or_trust");
  const [specialQpdCase, setSpecialQpdCase] = useState<SpecialQpdCase>("standard");
  const [registeredWithZimra, setRegisteredWithZimra] = useState(true);
  const [notice58TradeType, setNotice58TradeType] = useState("");
  const [yearsInOperation, setYearsInOperation] = useState("");
  const [manufacturingExportPercent, setManufacturingExportPercent] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const createNeedsYears = requiresYearsInOperation(taxpayerCategory);
  const createProfileSummary = useMemo(
    () =>
      describeBusinessProfileSummary({
        taxpayerCategory,
        specialQpdCase,
        registeredWithZimra,
        notice58TradeType,
        yearsInOperation,
        manufacturingExportPercent,
      }),
    [
      taxpayerCategory,
      specialQpdCase,
      registeredWithZimra,
      notice58TradeType,
      yearsInOperation,
      manufacturingExportPercent,
    ]
  );

  function resetCreateForm() {
    setName("");
    setShowCreateDefaults(false);
    setDefaultExchangeRate("26.8");
    setTaxpayerCategory("company_or_trust");
    setSpecialQpdCase("standard");
    setRegisteredWithZimra(true);
    setNotice58TradeType("");
    setYearsInOperation("");
    setManufacturingExportPercent("");
  }

  async function load(force = false) {
    try {
      const data = await api.listBusinesses({ force });
      const items = await Promise.all(
        data.map(async (business) => {
          try {
            const calcs = await api.listCalculations(business.id, { force });
            return { business, calculations: calcs };
          } catch {
            return { business, calculations: [] as QpdCalculationOut[] };
          }
        })
      );
      // Set both together so OverdueDigest, KPI strip, and ledger rows appear
      // in one commit without late vertical layout shift.
      setDigestItems(items);
      setBusinesses(data);
    } catch {
      if (!api.peekBusinesses()) {
        setError("Couldn't load your businesses. Is the API running?");
      }
    }
  }

  useEffect(() => {
    const hasWarmCache = Boolean(api.peekBusinesses());
    void load(hasWarmCache);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function warmBusiness(businessId: string, view?: "reconciliation" | "new") {
    api.prefetchBusinessWorkspace(businessId);
    const href =
      view === "new"
        ? `/dashboard/${businessId}/new`
        : view === "reconciliation"
        ? getBusinessViewHref(businessId, "reconciliation")
        : `/dashboard/${businessId}`;
    router.prefetch(href);
  }

  async function onDelete(id: string) {
    setDeletingId(id);
    setError("");
    try {
      await api.deleteBusiness(id);
      setBusinesses((prev) => prev?.filter((b) => b.id !== id) ?? null);
      setDigestItems((prev) => prev.filter((d) => d.business.id !== id));
      setConfirmingDeleteId(null);
    } catch {
      setError("Couldn't delete that business. Try again in a moment.");
    } finally {
      setDeletingId(null);
    }
  }

  const calcByBusiness = useMemo(
    () => new Map(digestItems.map((d) => [d.business.id, d.calculations])),
    [digestItems]
  );

  const portfolioInputs = useMemo(
    () =>
      (businesses ?? []).map((business) => ({
        business,
        calculations: calcByBusiness.get(business.id) ?? [],
      })),
    [businesses, calcByBusiness]
  );

  const portfolioSummary = useMemo(
    () => computePortfolioSummary(portfolioInputs),
    [portfolioInputs]
  );

  const filteredBusinesses = useMemo(
    () =>
      filterPortfolioBusinesses(portfolioInputs, {
        query,
        filter: statusFilter,
      }).map((item) => item.business),
    [portfolioInputs, query, statusFilter]
  );

  const hasActiveFilter = query.trim().length > 0 || statusFilter !== "all";

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!showCreateDefaults) {
      const trimmedName = name.trim();
      if (!trimmedName) {
        setError("Business name is required.");
        return;
      }
      setSubmitting(true);
      try {
        await api.createBusiness({ name: trimmedName });
        resetCreateForm();
        setShowForm(false);
        await load(true);
      } catch (err) {
        setError(
          extractApiErrorMessage(err, "Couldn't create that business. Check the values and try again.")
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const validation = validateBusinessProfileDraft({
      name,
      defaultExchangeRate,
      taxpayerCategory,
      specialQpdCase,
      registeredWithZimra,
      notice58TradeType,
      yearsInOperation,
      manufacturingExportPercent,
    });
    if (!validation.ok) {
      setError(validation.error);
      return;
    }

    setSubmitting(true);
    try {
      await api.createBusiness(validation.payload);
      resetCreateForm();
      setShowForm(false);
      await load(true);
    } catch (err) {
      setError(
        extractApiErrorMessage(err, "Couldn't create that business. Check the values and try again.")
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-paper">
      <TopBar />
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-12">
        <OverdueDigest items={digestItems} />

        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="font-display text-3xl text-ink sm:text-4xl">Dashboard</h1>
            <p className="mt-1.5 text-sm text-ink-soft">Track and file every business&rsquo;s QPD in one place.</p>
          </div>
          <Button variant="primary" onClick={() => setShowForm((s) => !s)} className="w-full sm:w-auto">
            {showForm ? "Cancel" : "+ Add a business"}
          </Button>
        </div>

        <ErrorNote>{error}</ErrorNote>

        {showForm && (
          <Card className="mt-6" letterhead>
            <h2 className="font-display text-xl text-ink">New business</h2>
            <form className="mt-4 space-y-4" onSubmit={onCreate}>
              <Field
                label="Business name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Enter business name"
              />
              <div className="border-t border-line pt-3">
                <button
                  type="button"
                  onClick={() => setShowCreateDefaults((v) => !v)}
                  className="flex w-full items-center justify-between text-left text-xs font-medium text-ink-soft hover:text-ink"
                >
                  <span>Taxpayer profile &amp; default rate (optional)</span>
                  <span className="text-usd">{showCreateDefaults ? "Hide" : "Configure"}</span>
                </button>
                {showCreateDefaults && (
                  <div className="mt-4 space-y-4">
                    <Field
                      label="Default exchange rate (ZiG per USD)"
                      type="number"
                      step="0.0001"
                      min="0.0001"
                      required
                      hint="Pre-fills new QPD calculations for this business."
                      value={defaultExchangeRate}
                      onChange={(e) => setDefaultExchangeRate(e.target.value)}
                    />
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="create-taxpayer-category"
                          className="block text-sm font-medium text-ink-soft"
                        >
                          Taxpayer classification
                        </label>
                        <select
                          id="create-taxpayer-category"
                          value={taxpayerCategory}
                          onChange={(e) => setTaxpayerCategory(e.target.value as TaxpayerCategory)}
                          className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
                        >
                          {TAXPAYER_CATEGORY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1.5">
                        <label
                          htmlFor="create-special-qpd-case"
                          className="block text-sm font-medium text-ink-soft"
                        >
                          QPD treatment
                        </label>
                        <select
                          id="create-special-qpd-case"
                          value={specialQpdCase}
                          onChange={(e) => {
                            const nextCase = e.target.value as SpecialQpdCase;
                            setSpecialQpdCase(nextCase);
                            if (nextCase === "notice58_unregistered_trade") {
                              setRegisteredWithZimra(false);
                            } else {
                              setNotice58TradeType("");
                              if (specialQpdCase === "notice58_unregistered_trade") {
                                setRegisteredWithZimra(true);
                              }
                            }
                          }}
                          className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
                        >
                          {SPECIAL_QPD_CASE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {createNeedsYears && (
                      <Field
                        label="Completed years in operation"
                        type="number"
                        min={1}
                        max={100}
                        step={1}
                        required
                        value={yearsInOperation}
                        onChange={(e) => setYearsInOperation(e.target.value)}
                      />
                    )}
                    {taxpayerCategory === "manufacturing_exporter" && (
                      <Field
                        label="Percentage of manufacturing output exported"
                        type="number"
                        min={0}
                        max={100}
                        step={0.01}
                        required
                        value={manufacturingExportPercent}
                        onChange={(e) => setManufacturingExportPercent(e.target.value)}
                      />
                    )}
                    {specialQpdCase === "notice58_unregistered_trade" ? (
                      <div className="space-y-1.5">
                        <label
                          htmlFor="create-notice58-trade-type"
                          className="block text-sm font-medium text-ink-soft"
                        >
                          Notice 58 trader category
                        </label>
                        <select
                          id="create-notice58-trade-type"
                          value={notice58TradeType}
                          onChange={(e) => setNotice58TradeType(e.target.value)}
                          className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
                        >
                          <option value="">Select category</option>
                          {NOTICE58_TRADE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <label className="flex items-start gap-2 text-sm text-ink-soft">
                        <input
                          type="checkbox"
                          checked={registeredWithZimra}
                          onChange={(e) => setRegisteredWithZimra(e.target.checked)}
                          className="mt-1"
                        />
                        <span>Registered with or applied for ZIMRA registration</span>
                      </label>
                    )}

                    {createProfileSummary && (
                      <p className="rounded border border-line bg-paper px-3 py-2 text-xs text-ink-soft">
                        {createProfileSummary}
                      </p>
                    )}
                  </div>
                )}
              </div>
              <div className="flex justify-end">
                <Button type="submit" variant="primary" disabled={submitting}>
                  {submitting ? "Saving…" : "Add business"}
                </Button>
              </div>
            </form>
          </Card>
        )}

        {businesses && businesses.length > 0 && (
          <section
            aria-label="Portfolio summary"
            className="mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line shadow-card lg:grid-cols-4"
          >
            <div className="bg-surface px-5 py-4">
              <p className="text-xs font-medium text-ink-faint">Portfolio</p>
              <p className="mt-1 font-display text-2xl tabular-nums text-ink">
                {portfolioSummary.totalBusinesses}
              </p>
              <p className="mt-1 text-xs text-ink-soft">
                {portfolioSummary.upToDateBusinesses} up to date
              </p>
            </div>

            <div className="bg-surface px-5 py-4">
              <p className="text-xs font-medium text-ink-faint">Overdue balance</p>
              <p
                className={`mt-1 font-mono text-lg font-semibold tabular-nums sm:text-xl ${
                  portfolioSummary.overdueUsd > 0.01 ? "text-danger" : "text-usd"
                }`}
              >
                {money(portfolioSummary.overdueUsd, "USD")}
              </p>
              <p className="mt-1 font-mono text-xs tabular-nums text-ink-soft">
                <span className={portfolioSummary.overdueZig > 0.01 ? "font-semibold text-danger" : ""}>
                  {money(portfolioSummary.overdueZig, "ZIG")}
                </span>{" "}
                ·{" "}
                {portfolioSummary.overdueInstalments === 0
                  ? "No overdue"
                  : `${portfolioSummary.overdueInstalments} overdue`}
              </p>
            </div>

            <div className="bg-surface px-5 py-4">
              <p className="text-xs font-medium text-ink-faint">Upcoming QPD</p>
              <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-ink sm:text-xl">
                {money(portfolioSummary.upcomingUsd, "USD")}
              </p>
              <p className="mt-1 font-mono text-xs tabular-nums text-ink-soft">
                {money(portfolioSummary.upcomingZig, "ZIG")} scheduled
              </p>
            </div>

            <div className="bg-surface px-5 py-4">
              <p className="text-xs font-medium text-ink-faint">Unconfirmed filings</p>
              <p
                className={`mt-1 font-display text-2xl tabular-nums ${
                  portfolioSummary.unconfirmedCalculations > 0 ? "text-zig" : "text-usd"
                }`}
              >
                {portfolioSummary.unconfirmedCalculations}
              </p>
              <p className="mt-1 text-xs text-ink-soft">
                {portfolioSummary.unconfirmedCalculations > 0
                  ? "Awaiting payment confirmation"
                  : "All filings confirmed"}
              </p>
            </div>
          </section>
        )}

        <div className="mt-8">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-xl text-ink">Your businesses</h2>
            {businesses && businesses.length > 0 && (
              <Eyebrow>
                {hasActiveFilter
                  ? `Showing ${filteredBusinesses.length} of ${businesses.length}`
                  : businesses.length === 1
                  ? "1 business"
                  : `${businesses.length} businesses`}
              </Eyebrow>
            )}
          </div>

          {businesses && businesses.length > 0 && (
            <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 sm:max-w-xs">
                <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-ink-faint">
                  <SearchIcon size={15} />
                </span>
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter businesses by name…"
                  aria-label="Filter businesses by name"
                  className="h-10 w-full rounded-md border border-line bg-surface pl-9 pr-12 text-sm text-ink placeholder:text-ink-faint focus:border-seal focus:outline-none"
                />
                {query.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="absolute inset-y-0 right-2 flex items-center px-1.5 text-xs font-medium text-ink-faint transition hover:text-ink"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div
                role="tablist"
                aria-label="Filter businesses by compliance status"
                className="flex w-full gap-1 rounded-md border border-line bg-surface p-1 sm:inline-flex sm:w-auto"
              >
                {FILTER_OPTIONS.map((opt) => {
                  const active = statusFilter === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setStatusFilter(opt.value)}
                      className={`inline-flex h-8 flex-1 items-center justify-center whitespace-nowrap rounded px-2.5 text-xs transition duration-150 sm:flex-initial sm:px-3 ${
                        active
                          ? "bg-seal font-semibold text-paper"
                          : "font-medium text-ink-soft hover:bg-paper hover:text-ink"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {businesses === null && (
            <div className="mt-3 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
              {[0, 1, 2].map((i) => (
                <div key={i} className="border-b border-line p-5 last:border-b-0">
                  <div className="h-4 w-40 animate-pulse rounded bg-paper" />
                  <div className="mt-3 h-3 w-24 animate-pulse rounded bg-paper" />
                </div>
              ))}
            </div>
          )}

          {businesses?.length === 0 && (
            <Card className="mt-3">
              <div className="flex flex-col gap-4">
                <div>
                  <p className="font-display text-lg text-ink">Start with your first business</p>
                  <p className="mt-1 max-w-2xl text-sm leading-relaxed text-ink-soft">
                    Use <strong className="text-ink">Add a business</strong> above to create its profile.
                    You can begin with the name and add tax defaults now or later.
                  </p>
                </div>
                <ol className="grid gap-3 border-t border-line pt-4 sm:grid-cols-3">
                  <li>
                    <span className="font-mono text-xs text-usd">01</span>
                    <p className="mt-1 text-sm font-semibold text-ink">Create the business</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-ink-faint">Set up the entity and its tax profile</p>
                  </li>
                  <li>
                    <span className="font-mono text-xs text-usd">02</span>
                    <p className="mt-1 text-sm font-semibold text-ink">Enter quarterly figures</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-ink-faint">Add sales, deductions and relevant assets</p>
                  </li>
                  <li>
                    <span className="font-mono text-xs text-usd">03</span>
                    <p className="mt-1 text-sm font-semibold text-ink">Review and export</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-ink-faint">Check the QPD schedule and save working papers</p>
                  </li>
                </ol>
                <div className="border-t border-line pt-3">
                  <Link href="/tutorial" className="text-sm font-medium text-usd underline-offset-4 hover:underline">
                    See how Twelve C calculates QPDs →
                  </Link>
                </div>
              </div>
            </Card>
          )}

          {businesses && businesses.length > 0 && filteredBusinesses.length === 0 && (
            <Card className="mt-3">
              <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
                <p className="text-sm text-ink-soft">
                  No businesses match this filter.
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setQuery("");
                    setStatusFilter("all");
                  }}
                >
                  Reset filters
                </Button>
              </div>
            </Card>
          )}

          {businesses && businesses.length > 0 && filteredBusinesses.length > 0 && (
            <div className="mt-3 overflow-hidden rounded-xl border border-line bg-surface shadow-card-raised">
              <div className="hidden grid-cols-[2.1fr_1.3fr_1.3fr_auto_28px] items-center gap-4 px-6 py-3 text-xs font-medium text-ink-faint md:grid">
                <span>Business</span>
                <span>Status</span>
                <span className="text-right">Amount due</span>
                <span className="text-right">Quick actions</span>
                <span />
              </div>

              {filteredBusinesses.map((b, idx) => {
                const badge = nextDueBadge(calcByBusiness.get(b.id), b);
                const initials = b.name
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((w) => w[0]?.toUpperCase())
                  .join("");
                const isConfirming = confirmingDeleteId === b.id;

                if (isConfirming) {
                  return (
                    <div
                      key={b.id}
                      className={`flex flex-wrap items-center justify-between gap-3 px-6 py-4 ${
                        idx > 0 ? "border-t border-line" : ""
                      }`}
                    >
                      <span className="text-sm text-danger">
                        {`Delete "${b.name}" and all its calculations? This can't be undone.`}
                      </span>
                      <div className="flex shrink-0 gap-2">
                        <button
                          onClick={() => onDelete(b.id)}
                          disabled={deletingId === b.id}
                          className="rounded-md bg-danger px-3 py-1.5 text-xs font-semibold text-paper transition disabled:opacity-50"
                        >
                          {deletingId === b.id ? "Deleting…" : "Yes, delete"}
                        </button>
                        <button
                          onClick={() => setConfirmingDeleteId(null)}
                          className="rounded-md border border-line px-3 py-1.5 text-xs text-ink-soft transition hover:text-ink"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={b.id}
                    onMouseEnter={() => warmBusiness(b.id)}
                    className={`group transition-colors duration-150 hover:bg-seal-soft ${idx > 0 ? "border-t border-line" : ""}`}
                  >
                    {/* Mobile / tablet stacked ledger card */}
                    <div className="flex flex-col gap-2.5 px-5 py-4 md:hidden">
                      <div className="flex items-center justify-between gap-3">
                        <Link
                          href={`/dashboard/${b.id}`}
                          onFocus={() => warmBusiness(b.id)}
                          className="flex min-w-0 items-center gap-3"
                        >
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-seal font-mono text-xs font-semibold text-paper">
                            {initials || "?"}
                          </span>
                          <span className="truncate font-display text-base text-ink">{b.name}</span>
                        </Link>
                        <button
                          onClick={() => setConfirmingDeleteId(b.id)}
                          aria-label={`Delete ${b.name}`}
                          className="shrink-0 rounded-md p-2 text-ink-faint transition duration-150 hover:bg-danger-soft hover:text-danger"
                        >
                          <TrashIcon />
                        </button>
                      </div>

                      {badge && (
                        <Link href={`/dashboard/${b.id}`} className={`flex items-center gap-2 text-sm ${STATUS_TEXT[badge.tone]}`}>
                          <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[badge.tone]}`} />
                          {badge.label}
                        </Link>
                      )}

                      <Link
                        href={`/dashboard/${b.id}`}
                        className={`font-mono text-sm tabular-nums ${badge?.tone === "danger" ? "font-semibold text-danger" : "text-ink"}`}
                      >
                        {badge?.amount ?? <span className="text-ink-faint">No balance due</span>}
                      </Link>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <Link
                          href={`/dashboard/${b.id}/new`}
                          onFocus={() => warmBusiness(b.id, "new")}
                          className="inline-flex min-h-[38px] items-center rounded border border-line bg-paper px-3 text-xs font-medium text-ink transition hover:border-seal hover:bg-seal-soft"
                        >
                          New QPD
                        </Link>
                        <Link
                          href={getBusinessViewHref(b.id, "reconciliation")}
                          onFocus={() => warmBusiness(b.id, "reconciliation")}
                          className="inline-flex min-h-[38px] items-center rounded border border-line bg-paper px-3 text-xs font-medium text-ink-soft transition hover:border-seal hover:bg-seal-soft hover:text-ink"
                        >
                          Reconcile
                        </Link>
                      </div>
                    </div>

                    {/* Desktop ledger row */}
                    <div className="hidden grid-cols-[2.1fr_1.3fr_1.3fr_auto_28px] items-center gap-4 px-6 py-4 md:grid">
                      <Link
                        href={`/dashboard/${b.id}`}
                        onFocus={() => warmBusiness(b.id)}
                        className="flex min-w-0 items-center gap-3"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-seal font-mono text-xs font-semibold text-paper">
                          {initials || "?"}
                        </span>
                        <span className="truncate font-display text-base text-ink transition group-hover:text-usd">
                          {b.name}
                        </span>
                      </Link>

                      {badge ? (
                        <Link href={`/dashboard/${b.id}`} className={`flex items-center gap-2 text-sm ${STATUS_TEXT[badge.tone]}`}>
                          <span className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[badge.tone]}`} />
                          <span className="truncate">{badge.label}</span>
                        </Link>
                      ) : (
                        <span />
                      )}

                      <Link
                        href={`/dashboard/${b.id}`}
                        className={`text-right font-mono text-sm tabular-nums ${badge?.tone === "danger" ? "font-semibold text-danger" : "text-ink"}`}
                      >
                        {badge?.amount ?? <span className="text-ink-faint">No balance due</span>}
                      </Link>

                      <div className="flex items-center justify-end gap-1.5">
                        <Link
                          href={`/dashboard/${b.id}/new`}
                          onMouseEnter={() => warmBusiness(b.id, "new")}
                          onFocus={() => warmBusiness(b.id, "new")}
                          className="inline-flex h-8 items-center whitespace-nowrap rounded border border-line bg-surface px-2.5 text-xs font-medium text-ink-soft transition hover:border-seal hover:bg-paper hover:text-ink"
                        >
                          New QPD
                        </Link>
                        <Link
                          href={getBusinessViewHref(b.id, "reconciliation")}
                          onMouseEnter={() => warmBusiness(b.id, "reconciliation")}
                          onFocus={() => warmBusiness(b.id, "reconciliation")}
                          className="inline-flex h-8 items-center whitespace-nowrap rounded border border-line bg-surface px-2.5 text-xs font-medium text-ink-soft transition hover:border-seal hover:bg-paper hover:text-ink"
                        >
                          Reconcile
                        </Link>
                        <Link
                          href={`/dashboard/${b.id}`}
                          aria-label={`Open ${b.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded text-ink-faint transition hover:text-ink"
                        >
                          <ChevronRight />
                        </Link>
                      </div>

                      <button
                        onClick={() => setConfirmingDeleteId(b.id)}
                        aria-label={`Delete ${b.name}`}
                        className="justify-self-end rounded-md p-1.5 text-ink-faint opacity-0 transition duration-150 hover:bg-danger-soft hover:text-danger group-hover:opacity-100 focus:opacity-100"
                      >
                        <TrashIcon />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

export default function DashboardPage() {
  return (
    <AuthGuard>
      <DashboardContent />
    </AuthGuard>
  );
}
