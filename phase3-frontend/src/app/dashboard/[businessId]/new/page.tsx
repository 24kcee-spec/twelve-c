"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { AssetRegister } from "@/components/AssetRegister";
import { AuthGuard } from "@/components/AuthGuard";
import { TopBar } from "@/components/TopBar";
import { PageBreadcrumb } from "@/components/PageBreadcrumb";
import { CurrencyPairInput } from "@/components/CurrencyPairInput";
import { LiveQpdPreview } from "@/components/LiveQpdPreview";
import { MonthlyIncomeCalculator, MonthlyIncomeHandle } from "@/components/MonthlyIncomeCalculator";
import { Button, Card, ErrorNote, Eyebrow, Field } from "@/components/ui";
import { api } from "@/lib/api";
import { useBusinessData } from "@/lib/useBusinessData";
import { formatDateTime, money } from "@/lib/format";
import { getTaxRules } from "@/lib/zimraMath";
import {
  buildRevisePrefill,
  computeEffectiveTaxRatePct,
  computeLiveQpdPreview,
} from "@/lib/qpdPreview";
import {
  emptyAdjustments,
  emptyExpenses,
  ApiError,
  CurrencyExpensesIn,
  CurrencyTaxAdjustmentsIn,
  QpdCalculationOut,
} from "@/lib/types";

const QUARTER_OPTIONS = [
  { value: 1, label: "QPD1 - Return 20 Mar / Pay 25 Mar (10% cumulative)" },
  { value: 2, label: "QPD2 - Return 20 Jun / Pay 25 Jun (35% cumulative)" },
  { value: 3, label: "QPD3 - Return 20 Sep / Pay 25 Sep (65% cumulative)" },
  { value: 4, label: "QPD4 - Return 15 Dec / Pay 20 Dec (100% cumulative)" },
];

function SectionCard({
  eyebrow,
  children,
}: {
  eyebrow: string;
  children: React.ReactNode;
}) {
  return (
    <Card letterhead>
      <Eyebrow>{eyebrow}</Eyebrow>
      <div className="mt-4 space-y-4">{children}</div>
    </Card>
  );
}

function NewCalculationContent({ businessId }: { businessId: string }) {
  const router = useRouter();
  const { business, error: loadError } = useBusinessData(businessId);

  const searchParams = useSearchParams();
  const paramTaxYear = useMemo(() => {
    const n = parseInt(searchParams.get("taxYear") ?? "", 10);
    return Number.isFinite(n) ? n : null;
  }, [searchParams]);
  const paramQuarter = useMemo(() => {
    const n = parseInt(searchParams.get("quarter") ?? "", 10);
    return n >= 1 && n <= 4 ? n : null;
  }, [searchParams]);
  const wantRevise = searchParams.get("revise") === "1";

  const initialYear = paramTaxYear ?? new Date().getFullYear();
  const [taxYear, setTaxYear] = useState(initialYear);
  const [taxYearInput, setTaxYearInput] = useState(String(initialYear));
  const [quarterLabel, setQuarterLabel] = useState("");
  const [quarter, setQuarter] = useState(paramQuarter ?? 1);
  const [usdSales, setUsdSales] = useState(0);
  const [zigSales, setZigSales] = useState(0);
  const [usdExpenses, setUsdExpenses] = useState<CurrencyExpensesIn>(emptyExpenses());
  const [zigExpenses, setZigExpenses] = useState<CurrencyExpensesIn>(emptyExpenses());
  const [usdAdjustments, setUsdAdjustments] = useState<CurrencyTaxAdjustmentsIn>(emptyAdjustments());
  const [zigAdjustments, setZigAdjustments] = useState<CurrencyTaxAdjustmentsIn>(emptyAdjustments());
  const [calculating, setCalculating] = useState(false);
  const [incomeBlocked, setIncomeBlocked] = useState(true);
  const incomeRef = useRef<MonthlyIncomeHandle>(null);
  const [error, setError] = useState("");

  const [showAdjustments, setShowAdjustments] = useState(false);
  const [showTaxComputeAdj, setShowTaxComputeAdj] = useState(false);
  const [assessedLossUsd, setAssessedLossUsd] = useState(0);
  const [assessedLossZig, setAssessedLossZig] = useState(0);
  const [withholdingCreditsUsd, setWithholdingCreditsUsd] = useState(0);
  const [withholdingCreditsZig, setWithholdingCreditsZig] = useState(0);
  const [sportsCreditUsd, setSportsCreditUsd] = useState(0);
  const [sportsCreditZig, setSportsCreditZig] = useState(0);

  const [exchangeRate, setExchangeRate] = useState<number | null>(null);
  const [taxRatePct, setTaxRatePct] = useState<number | null>(null);
  const [aidsLevyPct, setAidsLevyPct] = useState<number | null>(null);
  const [exchangeRateInput, setExchangeRateInput] = useState("");
  const [taxRateInput, setTaxRateInput] = useState("");
  const [aidsLevyInput, setAidsLevyInput] = useState("");
  const [showRateSettings, setShowRateSettings] = useState(false);
  const [ratesInitialized, setRatesInitialized] = useState(false);

  const [calculations, setCalculations] = useState<QpdCalculationOut[] | null>(
    () => api.peekCalculations(businessId) ?? null
  );
  const [calcsError, setCalcsError] = useState("");
  const [inputsInitialized, setInputsInitialized] = useState(false);
  const [quarterInitialized, setQuarterInitialized] = useState(paramQuarter !== null);
  const [reviseInitialized, setReviseInitialized] = useState(!wantRevise);
  const [revisingCalc, setRevisingCalc] = useState<QpdCalculationOut | null>(null);
  const [carryConfirmedPayment, setCarryConfirmedPayment] = useState(true);
  const [deletingDuplicate, setDeletingDuplicate] = useState(false);

  function syncRateDrafts(rate: number, _taxPct: number, _aidsPct: number, year = taxYear) {
    setExchangeRate(rate);
    setExchangeRateInput(String(rate));
    try {
      const rules = getTaxRules(year);
      const taxPct = rules.corporateTaxRate * 100;
      const aidsPct = rules.aidsLevyRate * 100;
      setTaxRatePct(taxPct);
      setAidsLevyPct(aidsPct);
      setTaxRateInput(String(Number(taxPct.toFixed(4))));
      setAidsLevyInput(String(Number(aidsPct.toFixed(4))));
    } catch {
      setTaxRatePct(null);
      setAidsLevyPct(null);
      setTaxRateInput("");
      setAidsLevyInput("");
    }
  }

  function enterReviseMode(calc: QpdCalculationOut) {
    const prefill = buildRevisePrefill(calc, business);
    setRevisingCalc(calc);
    setTaxYear(prefill.taxYear);
    setTaxYearInput(String(prefill.taxYear));
    setQuarter(prefill.quarter);
    setQuarterLabel(prefill.quarterLabel);
    setUsdSales(prefill.usdSales);
    setZigSales(prefill.zigSales);
    setUsdExpenses(prefill.usdExpenses);
    setZigExpenses(prefill.zigExpenses);
    setUsdAdjustments(prefill.usdAdjustments);
    setZigAdjustments(prefill.zigAdjustments);
    syncRateDrafts(prefill.exchangeRate, prefill.taxRatePct, prefill.aidsLevyPct, prefill.taxYear);
    setAssessedLossUsd(prefill.assessedLossUsd);
    setAssessedLossZig(prefill.assessedLossZig);
    setWithholdingCreditsUsd(prefill.withholdingCreditsUsd);
    setWithholdingCreditsZig(prefill.withholdingCreditsZig);
    setSportsCreditUsd(prefill.sportsCreditUsd);
    setSportsCreditZig(prefill.sportsCreditZig);
    const hasComputeAdj =
      Object.values(prefill.usdAdjustments).some((v) => v > 0) ||
      Object.values(prefill.zigAdjustments).some((v) => v > 0);
    if (
      prefill.assessedLossUsd ||
      prefill.assessedLossZig ||
      prefill.withholdingCreditsUsd ||
      prefill.withholdingCreditsZig ||
      prefill.sportsCreditUsd ||
      prefill.sportsCreditZig ||
      hasComputeAdj
    ) {
      setShowAdjustments(true);
    }
    if (hasComputeAdj) setShowTaxComputeAdj(true);
    setCarryConfirmedPayment(prefill.confirmedPayment !== null);
    setRatesInitialized(true);
    setInputsInitialized(true);
    setQuarterInitialized(true);
    setError("");
  }

  useEffect(() => {
    if (business && !ratesInitialized) {
      syncRateDrafts(
        business.default_exchange_rate,
        business.default_tax_rate * 100,
        business.default_aids_levy_rate * 100,
        taxYear
      );
      setRatesInitialized(true);
    }
  }, [business, ratesInitialized]);

  useEffect(() => {
    let cancelled = false;
    const cached = api.peekCalculations(businessId);
    if (cached) {
      setCalculations(cached);
    }
    api
      .listCalculations(businessId, { force: Boolean(cached) })
      .then((data) => {
        if (!cancelled) setCalculations(data);
      })
      .catch(() => {
        if (!cancelled && !cached) {
          setCalculations([]);
          setCalcsError("Couldn't check for existing calculations - proceed carefully.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [businessId]);

  // Enter revise mode automatically when launched with ?revise=1
  useEffect(() => {
    if (!wantRevise || reviseInitialized || !calculations) return;
    const targetYear = paramTaxYear ?? taxYear;
    const targetQuarter = paramQuarter ?? quarter;
    const match = calculations.find((c) => c.tax_year === targetYear && c.quarter === targetQuarter);
    if (match) {
      enterReviseMode(match);
    }
    setReviseInitialized(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantRevise, reviseInitialized, calculations]);

  // Prefill deductions and adjustments from the most recent calculation
  // once the list has loaded (skipped if already initialized by Revise mode).
  useEffect(() => {
    if (calculations && calculations.length > 0 && !inputsInitialized && reviseInitialized) {
      const latest = calculations[0].input_json;
      setUsdExpenses({ ...emptyExpenses(), ...latest.usd_expenses });
      setZigExpenses({ ...emptyExpenses(), ...latest.zig_expenses });
      const latestUsdAdj = latest.usd_adjustments
        ? { ...emptyAdjustments(), ...latest.usd_adjustments }
        : emptyAdjustments();
      const latestZigAdj = latest.zig_adjustments
        ? { ...emptyAdjustments(), ...latest.zig_adjustments }
        : emptyAdjustments();
      setUsdAdjustments(latestUsdAdj);
      setZigAdjustments(latestZigAdj);
      setAssessedLossUsd(latest.assessed_loss_usd);
      setAssessedLossZig(latest.assessed_loss_zig);
      setWithholdingCreditsUsd(latest.withholding_credits_usd);
      setWithholdingCreditsZig(latest.withholding_credits_zig);
      const hasComputeAdj =
        Object.values(latestUsdAdj).some((v) => v > 0) ||
        Object.values(latestZigAdj).some((v) => v > 0);
      if (
        latest.assessed_loss_usd ||
        latest.assessed_loss_zig ||
        latest.withholding_credits_usd ||
        latest.withholding_credits_zig ||
        hasComputeAdj
      ) {
        setShowAdjustments(true);
      }
      if (hasComputeAdj) setShowTaxComputeAdj(true);
      setInputsInitialized(true);
    }
  }, [calculations, inputsInitialized, reviseInitialized]);

  // Default to the first quarter this tax year that hasn't been calculated yet.
  useEffect(() => {
    if (calculations && !quarterInitialized) {
      const usedQuarters = new Set(
        calculations.filter((c) => c.tax_year === taxYear).map((c) => c.quarter)
      );
      const nextQuarter = [1, 2, 3, 4].find((q) => !usedQuarters.has(q));
      if (nextQuarter) setQuarter(nextQuarter);
      setQuarterInitialized(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calculations, quarterInitialized]);

  const duplicateCalc = useMemo(() => {
    if (!calculations) return null;
    return calculations.find((c) => c.tax_year === taxYear && c.quarter === quarter) ?? null;
  }, [calculations, taxYear, quarter]);

  const blockingDuplicate =
    duplicateCalc && duplicateCalc.id !== revisingCalc?.id ? duplicateCalc : null;

  async function deleteDuplicate() {
    if (!blockingDuplicate) return;
    setDeletingDuplicate(true);
    setError("");
    try {
      await api.deleteCalculation(businessId, blockingDuplicate.id);
      setCalculations((prev) => prev?.filter((c) => c.id !== blockingDuplicate.id) ?? null);
    } catch (err) {
      setError(
        err instanceof ApiError && typeof err.detail === "string"
          ? err.detail
          : "Couldn't delete that calculation. Try again in a moment."
      );
    } finally {
      setDeletingDuplicate(false);
    }
  }

  function updateExpense(which: "usd" | "zig", field: keyof CurrencyExpensesIn, value: number) {
    if (which === "usd") setUsdExpenses((prev) => ({ ...prev, [field]: value }));
    else setZigExpenses((prev) => ({ ...prev, [field]: value }));
  }

  function updateAdjustment(
    which: "usd" | "zig",
    field: keyof CurrencyTaxAdjustmentsIn,
    value: number
  ) {
    if (which === "usd") setUsdAdjustments((prev) => ({ ...prev, [field]: value }));
    else setZigAdjustments((prev) => ({ ...prev, [field]: value }));
  }

  function resetRatesToBusinessDefault() {
    if (!business) return;
    syncRateDrafts(
      business.default_exchange_rate,
      business.default_tax_rate * 100,
      business.default_aids_levy_rate * 100,
      taxYear
    );
  }

  const ratesDifferFromDefault = Boolean(
    business &&
      ratesInitialized &&
      (exchangeRate === null ||
        Math.abs(exchangeRate - business.default_exchange_rate) > 1e-4)
  );

  const effectiveRatePct =
    taxRatePct !== null && aidsLevyPct !== null
      ? computeEffectiveTaxRatePct(taxRatePct, aidsLevyPct)
      : null;

  const totalDeductionsUsd =
    usdExpenses.cost_of_sales + usdExpenses.salaries + usdExpenses.other_expenses + usdExpenses.capital_allowances;
  const totalDeductionsZig =
    zigExpenses.cost_of_sales + zigExpenses.salaries + zigExpenses.other_expenses + zigExpenses.capital_allowances;

  const livePreview = useMemo(
    () =>
      computeLiveQpdPreview({
        taxYear,
        quarter,
        usdSales,
        zigSales,
        usdExpenses,
        zigExpenses,
        usdAdjustments,
        zigAdjustments,
        exchangeRate,
        taxRatePct,
        aidsLevyPct,
        assessedLossUsd,
        assessedLossZig,
        withholdingCreditsUsd,
        withholdingCreditsZig,
        sportsCreditUsd,
        sportsCreditZig,
        calculations: calculations ?? [],
      }),
    [
      taxYear,
      quarter,
      usdSales,
      zigSales,
      usdExpenses,
      zigExpenses,
      usdAdjustments,
      zigAdjustments,
      exchangeRate,
      taxRatePct,
      aidsLevyPct,
      assessedLossUsd,
      assessedLossZig,
      withholdingCreditsUsd,
      withholdingCreditsZig,
      sportsCreditUsd,
      sportsCreditZig,
      calculations,
    ]
  );

  const parsedTaxYearDraft = parseInt(taxYearInput, 10);
  const yearValid = (() => {
    if (!/^\d{4}$/.test(taxYearInput.trim()) || !Number.isInteger(parsedTaxYearDraft)) return false;
    try {
      getTaxRules(parsedTaxYearDraft);
      return true;
    } catch {
      return false;
    }
  })();
  const yearError = yearValid ? null : "Twelve C currently supports tax years 2025 and 2026 only.";

  const salesError =
    !Number.isFinite(usdSales) || !Number.isFinite(zigSales) || usdSales < 0 || zigSales < 0
      ? "Sales figures must be zero or positive."
      : null;

  const rateError = (() => {
    if (ratesInitialized && (exchangeRate === null || !Number.isFinite(exchangeRate) || exchangeRate <= 0)) {
      return "Exchange rate must be greater than zero.";
    }
    if (taxRatePct !== null && (!Number.isFinite(taxRatePct) || taxRatePct < 0 || taxRatePct > 100)) {
      return "Tax rate must be between 0% and 100%.";
    }
    if (aidsLevyPct !== null && (!Number.isFinite(aidsLevyPct) || aidsLevyPct < 0 || aidsLevyPct > 100)) {
      return "AIDS levy must be between 0% and 100%.";
    }
    return null;
  })();

  const adjustmentError = (() => {
    const usdAddbacks =
      usdAdjustments.depreciation +
      usdAdjustments.unapproved_donations +
      usdAdjustments.entertainment +
      usdAdjustments.fines_penalties;
    if (usdAddbacks > usdExpenses.other_expenses + 1e-9) {
      return `USD non-deductible add-backs (${money(usdAddbacks, "USD")}) exceed USD other expenses (${money(usdExpenses.other_expenses, "USD")}).`;
    }
    const zigAddbacks =
      zigAdjustments.depreciation +
      zigAdjustments.unapproved_donations +
      zigAdjustments.entertainment +
      zigAdjustments.fines_penalties;
    if (zigAddbacks > zigExpenses.other_expenses + 1e-9) {
      return `ZiG non-deductible add-backs (${money(zigAddbacks, "ZIG")}) exceed ZiG other expenses (${money(zigExpenses.other_expenses, "ZIG")}).`;
    }
    if (usdAdjustments.exempt_income > usdSales + 1e-9) {
      return `USD exempt income (${money(usdAdjustments.exempt_income, "USD")}) cannot exceed USD sales (${money(usdSales, "USD")}).`;
    }
    if (zigAdjustments.exempt_income > zigSales + 1e-9) {
      return `ZiG exempt income (${money(zigAdjustments.exempt_income, "ZIG")}) cannot exceed ZiG sales (${money(zigSales, "ZIG")}).`;
    }
    return null;
  })();

  const blockingReason = loadError
    ? loadError
    : yearError
    ? yearError
    : blockingDuplicate
    ? `QPD${quarter} for ${taxYear} already exists — click "Load values to revise" or delete it above.`
    : incomeBlocked
    ? "Waiting for monthly income figures to finish loading or finish editing."
    : salesError
    ? salesError
    : rateError
    ? rateError
    : adjustmentError;

  const canSubmit = !blockingReason;

  async function runCalculation(e: React.FormEvent) {
    e.preventDefault();
    if (blockingDuplicate) {
      setError("Load the existing calculation to revise, or delete it before recalculating.");
      return;
    }
    if (!canSubmit) {
      setError(blockingReason || "Check your inputs before submitting.");
      return;
    }
    setError("");
    setCalculating(true);
    try {
      await incomeRef.current?.flush();
      const payload = {
        tax_year: taxYear,
        quarter_label: quarterLabel.trim() || `QPD${quarter}`,
        quarter,
        usd_sales: usdSales,
        zig_sales: zigSales,
        usd_expenses: usdExpenses,
        zig_expenses: zigExpenses,
        usd_adjustments: usdAdjustments,
        zig_adjustments: zigAdjustments,
        exchange_rate: exchangeRate,
        tax_rate: taxRatePct !== null ? taxRatePct / 100 : null,
        aids_levy_rate: aidsLevyPct !== null ? aidsLevyPct / 100 : null,
        assessed_loss_usd: assessedLossUsd,
        assessed_loss_zig: assessedLossZig,
        withholding_credits_usd: withholdingCreditsUsd,
        withholding_credits_zig: withholdingCreditsZig,
        sports_expenditure_credit_usd: sportsCreditUsd,
        sports_expenditure_credit_zig: sportsCreditZig,
      };

      const created = await api.createCalculation(businessId, payload);

      if (revisingCalc) {
        if (revisingCalc.payment_confirmed_at !== null && carryConfirmedPayment) {
          await api.confirmActualPayment(businessId, created.id, {
            actual_usd_paid: revisingCalc.actual_usd_paid ?? 0,
            actual_zig_paid: revisingCalc.actual_zig_paid ?? 0,
          });
        }
        if (revisingCalc.id !== created.id) {
          try {
            await api.deleteCalculation(businessId, revisingCalc.id);
          } catch {
            // The revised calculation is already persisted cleanly.
          }
        }
      }

      router.push(`/dashboard/${businessId}`);
    } catch (err) {
      setError(
        err instanceof ApiError && typeof err.detail === "string"
          ? err.detail
          : "Couldn't run that calculation. Check the figures and try again."
      );
      setCalculating(false);
    }
  }

  const preferManualWhenMismatch = useMemo(() => {
    if (!revisingCalc) return null;
    return {
      key: revisingCalc.id,
      usd: revisingCalc.input_json.usd_sales,
      zig: revisingCalc.input_json.zig_sales,
    };
  }, [revisingCalc]);

  const pageTitle = revisingCalc ? `Revise ${revisingCalc.quarter_label}` : "New QPD calculation";

  return (
    <main className="min-h-screen bg-paper">
      <TopBar />
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
        <PageBreadcrumb
          backHref={`/dashboard/${businessId}`}
          backLabel={business ? `Back to ${business.name}` : "Back to business"}
          trail={[
            { label: "Dashboard", href: "/dashboard" },
            { label: business?.name ?? "Business", href: `/dashboard/${businessId}` },
            { label: pageTitle },
          ]}
        />
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <Eyebrow>{business ? business.name : "Loading\u2026"}</Eyebrow>
            <h1 className="mt-0.5 font-display text-2xl text-ink sm:text-3xl">{pageTitle}</h1>
          </div>
          <Link
            href={`/dashboard/${businessId}`}
            className="inline-flex h-9 shrink-0 items-center rounded-md border border-line px-3 text-sm font-medium text-ink-soft transition hover:bg-surface hover:text-ink"
          >
            Cancel
          </Link>
        </div>

        {loadError && (
          <div className="mt-6 rounded-md border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-danger">
            <p>{loadError}</p>
            <Link
              href="/dashboard"
              className="mt-2 inline-block text-xs font-semibold text-ink underline underline-offset-4 hover:text-seal"
            >
              &larr; Return to Dashboard
            </Link>
          </div>
        )}

        {revisingCalc && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-md border border-seal/50 bg-seal-soft px-4 py-3 text-sm">
            <p className="text-ink-soft">
              Revising <span className="font-semibold text-ink">{revisingCalc.quarter_label}</span> for{" "}
              <span className="font-mono">{revisingCalc.tax_year}</span>. Saving replaces the previous run
              cleanly.
            </p>
            <button
              type="button"
              onClick={() => setRevisingCalc(null)}
              className="text-xs font-semibold text-ink underline decoration-line underline-offset-4 hover:text-seal"
            >
              Switch to new run
            </button>
          </div>
        )}

        <div className="mt-8 grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <form onSubmit={runCalculation} className="space-y-5">
            <SectionCard eyebrow="Period">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Field
                    label="Tax year"
                    type="number"
                    min={2000}
                    max={2100}
                    required
                    value={taxYearInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setTaxYearInput(raw);
                      const trimmed = raw.trim();
                      if (/^\d{4}$/.test(trimmed)) {
                        const nextYear = parseInt(trimmed, 10);
                        try {
                          getTaxRules(nextYear);
                          setTaxYear(nextYear);
                          if (revisingCalc && nextYear !== revisingCalc.tax_year) {
                            setRevisingCalc(null);
                          }
                          syncRateDrafts(exchangeRate ?? business?.default_exchange_rate ?? 1, 0, 0, nextYear);
                        } catch {
                          // Keep the last supported calculation state; the inline
                          // validation message explains which tax years are available.
                        }
                      }
                    }}
                  />
                  {yearError && <p className="mt-1 text-xs text-danger">{yearError}</p>}
                </div>
                <Field
                  label="Note (optional)"
                  value={quarterLabel}
                  onChange={(e) => setQuarterLabel(e.target.value)}
                  placeholder="e.g. 'Revised after August sales'"
                />
              </div>
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-ink-soft">QPD quarter</span>
                <select
                  value={quarter}
                  onChange={(e) => {
                    const nextQ = parseInt(e.target.value, 10);
                    setQuarter(nextQ);
                    if (revisingCalc && nextQ !== revisingCalc.quarter) {
                      setRevisingCalc(null);
                    }
                  }}
                  className="w-full rounded border border-line bg-surface px-3 py-2.5 font-mono text-sm text-ink outline-none transition duration-150 ease-snap focus:border-seal"
                >
                  {QUARTER_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-xs text-ink-faint">
                  Which QPD you&apos;re filing for - the amount actually due nets this quarter&apos;s
                  cumulative target against what you&apos;ve confirmed paying in earlier quarters.
                </span>
              </label>

              {blockingDuplicate && (
                <div className="rounded-md border border-danger/40 bg-danger-soft px-3 py-3 text-sm">
                  <p className="text-danger">
                    {blockingDuplicate.quarter_label} for {taxYear} was already calculated on{" "}
                    {formatDateTime(blockingDuplicate.created_at)} -{" "}
                    {money(blockingDuplicate.result_json.total_tax_usd, "USD")} /{" "}
                    {money(blockingDuplicate.result_json.total_tax_zig, "ZIG")}. Revise that run
                    in place or delete it first.
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => enterReviseMode(blockingDuplicate)}
                      className="rounded-md bg-ink px-3 py-1.5 text-xs font-semibold text-paper transition hover:bg-seal hover:text-paper"
                    >
                      Load values to revise
                    </button>
                    <button
                      type="button"
                      onClick={deleteDuplicate}
                      disabled={deletingDuplicate}
                      className="rounded-md bg-danger px-3 py-1.5 text-xs font-semibold text-paper transition disabled:opacity-50"
                    >
                      {deletingDuplicate ? "Deleting\u2026" : "Delete existing calculation"}
                    </button>
                  </div>
                </div>
              )}

              {calcsError && <p className="text-xs text-danger">{calcsError}</p>}
            </SectionCard>

            <SectionCard eyebrow="Income">
              <MonthlyIncomeCalculator
                ref={incomeRef}
                onBlockedChange={setIncomeBlocked}
                businessId={businessId}
                taxYear={taxYear}
                quarter={quarter}
                onUsdChange={setUsdSales}
                onZigChange={setZigSales}
                preferManualWhenMismatch={preferManualWhenMismatch}
              />
              <div className="grid grid-cols-1 gap-4 border-t border-line pt-4 sm:grid-cols-2">
                <Field
                  label="USD sales (annualized)"
                  type="number"
                  step="0.01"
                  min={0}
                  emptyIfZero
                  value={usdSales}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    setUsdSales(Number.isFinite(v) && v >= 0 ? v : 0);
                  }}
                />
                <Field
                  label="ZiG sales (annualized)"
                  type="number"
                  step="0.01"
                  min={0}
                  emptyIfZero
                  value={zigSales}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    setZigSales(Number.isFinite(v) && v >= 0 ? v : 0);
                  }}
                />
              </div>
              <p className="text-xs text-ink-faint">
                These two fields are what actually gets sent to the calculation - filled in
                automatically from the monthly breakdown above, or type directly in manual mode.
              </p>
            </SectionCard>

            <SectionCard eyebrow="Deductions">
              <div className="rounded-md border border-line bg-paper/30 px-3">
                <CurrencyPairInput
                  label="Cost of sales"
                  usdValue={usdExpenses.cost_of_sales}
                  zigValue={zigExpenses.cost_of_sales}
                  onUsdChange={(v) => updateExpense("usd", "cost_of_sales", v)}
                  onZigChange={(v) => updateExpense("zig", "cost_of_sales", v)}
                />
                <CurrencyPairInput
                  label="Salaries"
                  usdValue={usdExpenses.salaries}
                  zigValue={zigExpenses.salaries}
                  onUsdChange={(v) => updateExpense("usd", "salaries", v)}
                  onZigChange={(v) => updateExpense("zig", "salaries", v)}
                />
                <CurrencyPairInput
                  label="Other expenses"
                  usdValue={usdExpenses.other_expenses}
                  zigValue={zigExpenses.other_expenses}
                  onUsdChange={(v) => updateExpense("usd", "other_expenses", v)}
                  onZigChange={(v) => updateExpense("zig", "other_expenses", v)}
                />
                <CurrencyPairInput
                  label="Capital allowances"
                  usdValue={usdExpenses.capital_allowances}
                  zigValue={zigExpenses.capital_allowances}
                  onUsdChange={(v) => updateExpense("usd", "capital_allowances", v)}
                  onZigChange={(v) => updateExpense("zig", "capital_allowances", v)}
                />
              </div>
              <AssetRegister
                businessId={businessId}
                taxYear={taxYear}
                onApply={(usd, zig) => {
                  updateExpense("usd", "capital_allowances", usd);
                  updateExpense("zig", "capital_allowances", zig);
                }}
              />
            </SectionCard>

            <SectionCard eyebrow="Rate settings">
              <button
                type="button"
                onClick={() => setShowRateSettings((s) => !s)}
                className="flex w-full items-center justify-between gap-3 text-left text-sm"
              >
                <span className="text-ink-faint">
                  ZiG {exchangeRate ?? "\u2026"}/USD &middot;{" "}
                  {taxRatePct !== null ? Number(taxRatePct.toFixed(2)) : "\u2026"}% tax +{" "}
                  {aidsLevyPct !== null ? Number(aidsLevyPct.toFixed(2)) : "\u2026"}% AIDS levy
                  {effectiveRatePct !== null ? ` (${effectiveRatePct.toFixed(2)}% effective)` : ""}
                </span>
                <span className="shrink-0 text-usd">{showRateSettings ? "Hide" : "Edit"}</span>
              </button>
              {showRateSettings && (
                <div className="space-y-3 border-t border-line pt-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Field
                      label="Exchange rate"
                      type="number"
                      step="0.01"
                      min="0.01"
                      hint="ZiG per USD"
                      value={exchangeRateInput}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setExchangeRateInput(raw);
                        if (!raw.trim()) {
                          setExchangeRate(null);
                          return;
                        }
                        const n = parseFloat(raw);
                        setExchangeRate(Number.isFinite(n) ? n : null);
                      }}
                    />
                    <Field
                      label="Tax rate"
                      type="number"
                      step="0.01"
                      min={0}
                      max={100}
                      hint="% of taxable profit"
                      value={taxRateInput}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setTaxRateInput(raw);
                        if (!raw.trim()) {
                          setTaxRatePct(null);
                          return;
                        }
                        const n = parseFloat(raw);
                        setTaxRatePct(Number.isFinite(n) ? n : null);
                      }}
                    />
                    <Field
                      label="AIDS levy"
                      type="number"
                      step="0.01"
                      min={0}
                      max={100}
                      hint="% of tax payable"
                      value={aidsLevyInput}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setAidsLevyInput(raw);
                        if (!raw.trim()) {
                          setAidsLevyPct(null);
                          return;
                        }
                        const n = parseFloat(raw);
                        setAidsLevyPct(Number.isFinite(n) ? n : null);
                      }}
                    />
                  </div>
                  {rateError && <p className="text-xs text-danger">{rateError}</p>}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-faint">
                    <span>
                      {effectiveRatePct !== null
                        ? `Combined effective rate: ${effectiveRatePct.toFixed(2)}% of taxable profit.`
                        : "Enter valid tax and levy percentages."}
                    </span>
                    {ratesDifferFromDefault && business && (
                      <button
                        type="button"
                        onClick={resetRatesToBusinessDefault}
                        className="font-semibold text-seal hover:underline"
                      >
                        Reset to business default (ZiG {business.default_exchange_rate}/USD)
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-ink-faint">
                    These carry over from this business&apos;s saved defaults. Change them here for a
                    one-off recalculation without editing the business itself.
                  </p>
                </div>
              )}
            </SectionCard>

            <SectionCard eyebrow="Adjustments">
              <button
                type="button"
                onClick={() => setShowAdjustments((v) => !v)}
                className="flex w-full items-center justify-between text-left text-sm"
              >
                <span className="text-ink-faint">
                  Assessed loss b/f &middot; withholding credits &middot; TaRMS add-backs
                </span>
                <span className="text-usd">{showAdjustments ? "Hide" : "Edit"}</span>
              </button>
              {showAdjustments && (
                <div className="space-y-3 border-t border-line pt-4">
                  <p className="text-xs text-ink-faint">Optional. Leave at 0 if these don&apos;t apply.</p>
                  <CurrencyPairInput
                    label="Assessed loss b/f"
                    usdValue={assessedLossUsd}
                    zigValue={assessedLossZig}
                    onUsdChange={setAssessedLossUsd}
                    onZigChange={setAssessedLossZig}
                  />
                  <CurrencyPairInput
                    label="Eligible withholding tax credits"
                    usdValue={withholdingCreditsUsd}
                    zigValue={withholdingCreditsZig}
                    onUsdChange={setWithholdingCreditsUsd}
                    onZigChange={setWithholdingCreditsZig}
                  />
                  <p className="pt-1 text-xs text-ink-faint">
                    Enter only non-final withholding tax that is legally creditable and supported by a
                    withholding-tax certificate or official statement. Exclude final withholding tax.
                    Assessed loss reduces taxable profit before tax.
                  </p>
                  {taxYear >= 2026 && (
                    <div className="border-t border-line pt-3">
                      <CurrencyPairInput
                        label="Section 13C sports expenditure tax credit (qualifying companies only)"
                        usdValue={sportsCreditUsd}
                        zigValue={sportsCreditZig}
                        onUsdChange={setSportsCreditUsd}
                        onZigChange={setSportsCreditZig}
                      />
                      <p className="mt-1 text-xs text-ink-faint">
                        For qualifying expenditure on a rural sports academy or registered youth
                        development programme. Prior-year tax compliance, NSSA compliance and proof
                        are required. Maximum USD 10,000 equivalent. Unused credit is shown for you
                        to carry forward; Twelve C does not automatically manage the carry-forward.
                      </p>
                    </div>
                  )}

                  <div className="border-t border-line pt-3">
                    <button
                      type="button"
                      onClick={() => setShowTaxComputeAdj((v) => !v)}
                      className="flex w-full items-center justify-between text-left text-xs font-medium text-ink-soft hover:text-ink"
                    >
                      <span>Tax computation adjustments (optional add-backs &amp; reliefs)</span>
                      <span className="text-usd">{showTaxComputeAdj ? "Hide" : "Show"}</span>
                    </button>
                    {showTaxComputeAdj && (
                      <div className="mt-3 space-y-1 rounded-md border border-line bg-paper/30 px-3 py-2">
                        <p className="pb-2 text-xs text-ink-faint">
                          Non-deductible add-backs (depreciation, unapproved donations, entertainment,
                          fines/penalties) are added back from your entered &ldquo;Other expenses&rdquo;, so
                          their sum must be &le; Other expenses in that currency.
                        </p>
                        <CurrencyPairInput
                          label="Non-deductible depreciation"
                          usdValue={usdAdjustments.depreciation}
                          zigValue={zigAdjustments.depreciation}
                          onUsdChange={(v) => updateAdjustment("usd", "depreciation", v)}
                          onZigChange={(v) => updateAdjustment("zig", "depreciation", v)}
                        />
                        <CurrencyPairInput
                          label="Unapproved donations"
                          usdValue={usdAdjustments.unapproved_donations}
                          zigValue={zigAdjustments.unapproved_donations}
                          onUsdChange={(v) => updateAdjustment("usd", "unapproved_donations", v)}
                          onZigChange={(v) => updateAdjustment("zig", "unapproved_donations", v)}
                        />
                        <CurrencyPairInput
                          label="Entertainment expenses"
                          usdValue={usdAdjustments.entertainment}
                          zigValue={zigAdjustments.entertainment}
                          onUsdChange={(v) => updateAdjustment("usd", "entertainment", v)}
                          onZigChange={(v) => updateAdjustment("zig", "entertainment", v)}
                        />
                        <CurrencyPairInput
                          label="Fines & penalties"
                          usdValue={usdAdjustments.fines_penalties}
                          zigValue={zigAdjustments.fines_penalties}
                          onUsdChange={(v) => updateAdjustment("usd", "fines_penalties", v)}
                          onZigChange={(v) => updateAdjustment("zig", "fines_penalties", v)}
                        />
                        <CurrencyPairInput
                          label="Taxable asset recoupments"
                          usdValue={usdAdjustments.recoupments}
                          zigValue={zigAdjustments.recoupments}
                          onUsdChange={(v) => updateAdjustment("usd", "recoupments", v)}
                          onZigChange={(v) => updateAdjustment("zig", "recoupments", v)}
                        />
                        <CurrencyPairInput
                          label="Exempt / non-taxable income"
                          usdValue={usdAdjustments.exempt_income}
                          zigValue={zigAdjustments.exempt_income}
                          onUsdChange={(v) => updateAdjustment("usd", "exempt_income", v)}
                          onZigChange={(v) => updateAdjustment("zig", "exempt_income", v)}
                        />
                        <CurrencyPairInput
                          label="Allowable finance costs"
                          usdValue={usdAdjustments.finance_costs}
                          zigValue={zigAdjustments.finance_costs}
                          onUsdChange={(v) => updateAdjustment("usd", "finance_costs", v)}
                          onZigChange={(v) => updateAdjustment("zig", "finance_costs", v)}
                        />
                        <CurrencyPairInput
                          label="Scrapping allowance"
                          usdValue={usdAdjustments.scrapping_allowance}
                          zigValue={zigAdjustments.scrapping_allowance}
                          onUsdChange={(v) => updateAdjustment("usd", "scrapping_allowance", v)}
                          onZigChange={(v) => updateAdjustment("zig", "scrapping_allowance", v)}
                        />
                      </div>
                    )}
                  </div>
                  {adjustmentError && <p className="text-xs text-danger">{adjustmentError}</p>}
                </div>
              )}
            </SectionCard>

            <div className="lg:hidden">
              <LiveQpdPreview
                compact
                preview={livePreview}
                usdSales={usdSales}
                zigSales={zigSales}
                totalDeductionsUsd={totalDeductionsUsd}
                totalDeductionsZig={totalDeductionsZig}
                taxYear={taxYear}
                quarter={quarter}
              />
            </div>

            {revisingCalc && revisingCalc.payment_confirmed_at !== null && (
              <Card className="border-line bg-surface-2/50 py-4">
                <label className="flex cursor-pointer items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    checked={carryConfirmedPayment}
                    onChange={(e) => setCarryConfirmedPayment(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-seal"
                  />
                  <span>
                    <span className="font-medium text-ink">
                      Keep confirmed payment on revised QPD (
                      <span className="font-mono tabular-nums">
                        {money(revisingCalc.actual_usd_paid ?? 0, "USD")} /{" "}
                        {money(revisingCalc.actual_zig_paid ?? 0, "ZIG")}
                      </span>
                      )
                    </span>
                    <span className="mt-0.5 block text-xs text-ink-faint">
                      Uncheck if you want to clear the previous payment confirmation and re-enter what
                      you actually remitted.
                    </span>
                  </span>
                </label>
              </Card>
            )}

            <ErrorNote>{error}</ErrorNote>

            {blockingReason && !error && (
              <p className="text-right text-xs text-danger">{blockingReason}</p>
            )}

            <div className="flex items-center justify-end gap-3 pt-1">
              <Button type="submit" variant="primary" disabled={calculating || !canSubmit}>
                {calculating
                  ? "Saving\u2026"
                  : revisingCalc
                  ? "Save revised QPD"
                  : "Calculate QPD"}
              </Button>
            </div>
          </form>

          <aside className="hidden lg:sticky lg:top-20 lg:block">
            <LiveQpdPreview
              preview={livePreview}
              usdSales={usdSales}
              zigSales={zigSales}
              totalDeductionsUsd={totalDeductionsUsd}
              totalDeductionsZig={totalDeductionsZig}
              taxYear={taxYear}
              quarter={quarter}
            />
          </aside>
        </div>
      </div>
    </main>
  );
}

export default function NewCalculationPage() {
  const params = useParams<{ businessId: string }>();
  const businessId = params.businessId;

  return (
    <AuthGuard>
      <Suspense fallback={null}>
        <NewCalculationContent businessId={businessId} />
      </Suspense>
    </AuthGuard>
  );
}