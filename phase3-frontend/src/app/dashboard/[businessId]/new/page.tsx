"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { AssetRegister } from "@/components/AssetRegister";
import { AuthGuard } from "@/components/AuthGuard";
import { TopBar } from "@/components/TopBar";
import { PageBreadcrumb } from "@/components/PageBreadcrumb";
import { CurrencyPairInput } from "@/components/CurrencyPairInput";
import { LiveQpdPreview } from "@/components/LiveQpdPreview";
import { InPageNavigation } from "@/components/InPageNavigation";
import { MonthlyIncomeCalculator, MonthlyIncomeHandle } from "@/components/MonthlyIncomeCalculator";
import { Button, Card, ErrorNote, Eyebrow, Field } from "@/components/ui";
import { api, extractApiErrorMessage } from "@/lib/api";
import {
  getTaxpayerClassificationWarning,
  SPECIAL_CASE_SHORT_LABELS,
  TAXPAYER_CATEGORY_SHORT_LABELS,
} from "@/lib/businessProfile";
import { useBusinessData } from "@/lib/useBusinessData";
import { formatDateTime, money } from "@/lib/format";
import { defaultTaxYear, getTaxRules, resolveTaxpayerTaxRate, resolveWithholdingBreakdown } from "@/lib/zimraMath";
import {
  buildRevisePrefill,
  computeLiveQpdPreview,
  extractRbzExchangeRate,
  resolveBroughtForwardTaxYear,
  resolveDefaultExchangeRatePrefill,
  resolveEffectiveExchangeRate,
} from "@/lib/qpdPreview";
import {
  buildQpdDraftStorageKey,
  buildValidationSummaryItems,
  isMeaningfulQpdDraft,
  parseQpdFormDraft,
  QPD_DRAFT_VERSION,
  QpdFormDraft,
} from "@/lib/qpdDraft";
import {
  emptyAdjustments,
  emptyExpenses,
  CurrencyExpensesIn,
  CurrencyTaxAdjustmentsIn,
  PluginOut,
  QpdCalculationOut,
} from "@/lib/types";

const QUARTER_OPTIONS = [
  { value: 1, label: "QPD1 · 10% instalment (10% cum.) — Return 20 Mar / Pay 25 Mar", inst: "10%", cum: "10%" },
  { value: 2, label: "QPD2 · 25% instalment (35% cum.) — Return 20 Jun / Pay 25 Jun", inst: "25%", cum: "35%" },
  { value: 3, label: "QPD3 · 30% instalment (65% cum.) — Return 20 Sep / Pay 25 Sep", inst: "30%", cum: "65%" },
  { value: 4, label: "QPD4 · 35% instalment (100% cum.) — Return 15 Dec / Pay 20 Dec", inst: "35%", cum: "100%" },
];

function parseNumericDraft(raw: string): { valid: boolean; value: number; message?: string } {
  const trimmed = raw.trim();
  if (trimmed === "") return { valid: true, value: 0 };
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return { valid: false, value: 0, message: "Enter a valid number." };
  if (n < 0) return { valid: false, value: 0, message: "Must be 0 or greater." };
  return { valid: true, value: n };
}

function SectionCard({
  id,
  eyebrow,
  badge,
  description,
  children,
}: {
  id?: string;
  eyebrow: string;
  badge?: React.ReactNode;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div id={id} className={id ? "scroll-mt-28" : undefined}>
      <Card letterhead>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Eyebrow>{eyebrow}</Eyebrow>
          {badge}
        </div>
        {description && <p className="mt-2 text-xs leading-relaxed text-ink-faint">{description}</p>}
        <div className="mt-4 space-y-4">{children}</div>
      </Card>
    </div>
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

  const initialYear = paramTaxYear ?? defaultTaxYear();
  const [taxYear, setTaxYear] = useState(initialYear);
  const [taxYearInput, setTaxYearInput] = useState(String(initialYear));
  const [quarterLabel, setQuarterLabel] = useState("");
  const [quarter, setQuarter] = useState(paramQuarter ?? 1);
  const [usdSales, setUsdSales] = useState(0);
  const [zigSales, setZigSales] = useState(0);
  const [usdSalesDraft, setUsdSalesDraft] = useState("");
  const [zigSalesDraft, setZigSalesDraft] = useState("");
  const [usdSalesError, setUsdSalesError] = useState<string | null>(null);
  const [zigSalesError, setZigSalesError] = useState<string | null>(null);
  const [invalidPairFields, setInvalidPairFields] = useState<Record<string, boolean>>({});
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
  const [showCreditsSection, setShowCreditsSection] = useState(false);
  const [showWhtSection, setShowWhtSection] = useState(false);
  const [showNotice58Optional, setShowNotice58Optional] = useState(false);

  const [assessedLossUsd, setAssessedLossUsd] = useState(0);
  const [assessedLossZig, setAssessedLossZig] = useState(0);

  // Pre-levy credits
  const [otherTaxCreditsUsd, setOtherTaxCreditsUsd] = useState(0);
  const [otherTaxCreditsZig, setOtherTaxCreditsZig] = useState(0);
  const [otherTaxCreditReference, setOtherTaxCreditReference] = useState("");

  // Post-levy WHT prepayments
  const [withholdingSection80Usd, setWithholdingSection80Usd] = useState(0);
  const [withholdingSection80Zig, setWithholdingSection80Zig] = useState(0);
  const [withholdingDirectorsFeesUsd, setWithholdingDirectorsFeesUsd] = useState(0);
  const [withholdingDirectorsFeesZig, setWithholdingDirectorsFeesZig] = useState(0);
  const [withholdingOtherUsd, setWithholdingOtherUsd] = useState(0);
  const [withholdingOtherZig, setWithholdingOtherZig] = useState(0);
  const [withholdingCreditReference, setWithholdingCreditReference] = useState("");

  // Section 13C sports development credit
  const [sportsCreditUsd, setSportsCreditUsd] = useState(0);
  const [sportsCreditZig, setSportsCreditZig] = useState(0);
  const [sportsActivityType, setSportsActivityType] = useState<
    "rural_sports_academy" | "registered_youth_development_programme" | ""
  >("");
  const [sportsProgrammeName, setSportsProgrammeName] = useState("");
  const [sportsProgrammeRegistrationReference, setSportsProgrammeRegistrationReference] = useState("");
  const [sportsRuralLocation, setSportsRuralLocation] = useState("");
  const [sportsRuralAcademyQualificationConfirmed, setSportsRuralAcademyQualificationConfirmed] =
    useState(false);
  const [sportsExpenditureDate, setSportsExpenditureDate] = useState("");
  const [sportsPriorYearTaxCompliant, setSportsPriorYearTaxCompliant] = useState(false);
  const [sportsNssaCompliant, setSportsNssaCompliant] = useState(false);
  const [sportsEvidenceReference, setSportsEvidenceReference] = useState("");
  const [sportsCorporateTaxpayerConfirmed, setSportsCorporateTaxpayerConfirmed] = useState(false);
  const [sportsExchangeRateSource, setSportsExchangeRateSource] = useState("");
  const [sportsCreditBroughtForwardUsd, setSportsCreditBroughtForwardUsd] = useState(0);
  const [sportsCreditBroughtForwardZig, setSportsCreditBroughtForwardZig] = useState(0);
  const [sportsCreditBroughtForwardTaxYear, setSportsCreditBroughtForwardTaxYear] = useState<number | null>(
    null
  );
  const [sportsCreditBroughtForwardReference, setSportsCreditBroughtForwardReference] = useState("");

  const [exchangeRate, setExchangeRate] = useState<number | null>(null);
  const [taxRatePct, setTaxRatePct] = useState<number | null>(null);
  const [aidsLevyPct, setAidsLevyPct] = useState<number | null>(null);
  const [exchangeRateInput, setExchangeRateInput] = useState("");
  const [exchangeRateSource, setExchangeRateSource] = useState("");
  const [exchangeRateDate, setExchangeRateDate] = useState("");
  const [exchangeRateOrigin, setExchangeRateOrigin] = useState<"user_entered" | "retrieved">("user_entered");
  const [showRateProvenance, setShowRateProvenance] = useState(false);

  const [tinyfishPlugin, setTinyfishPlugin] = useState<PluginOut | null>(null);
  const [fetchingRbzRate, setFetchingRbzRate] = useState(false);
  const [rbzFetchNote, setRbzFetchNote] = useState<string | null>(null);

  const [calculations, setCalculations] = useState<QpdCalculationOut[] | null>(
    () => api.peekCalculations(businessId) ?? null
  );
  const [calcsError, setCalcsError] = useState("");
  const [inputsInitialized, setInputsInitialized] = useState(false);
  const [quarterInitialized, setQuarterInitialized] = useState(paramQuarter !== null);
  const [reviseInitialized, setReviseInitialized] = useState(!wantRevise);
  const [rateInitialized, setRateInitialized] = useState(false);
  const [revisingCalc, setRevisingCalc] = useState<QpdCalculationOut | null>(null);
  const [carryConfirmedPayment, setCarryConfirmedPayment] = useState(true);
  const [deletingDuplicate, setDeletingDuplicate] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [restoredDraftInfo, setRestoredDraftInfo] = useState<{
    key: string;
    savedAt: string;
    usd: number;
    zig: number;
  } | null>(null);
  const checkedDraftKeysRef = useRef<Set<string>>(new Set());
  const validationSummaryRef = useRef<HTMLDivElement>(null);

  const setPairValidity = useCallback((key: string, valid: boolean) => {
    setInvalidPairFields((prev) => {
      const nextInvalid = !valid;
      if (Boolean(prev[key]) === nextInvalid) return prev;
      const copy = { ...prev };
      if (nextInvalid) copy[key] = true;
      else delete copy[key];
      return copy;
    });
  }, []);

  useEffect(() => {
    const check = parseNumericDraft(usdSalesDraft);
    if (check.valid && Math.abs(check.value - usdSales) > 1e-9) {
      setUsdSalesDraft(usdSales === 0 ? "" : String(usdSales));
      setUsdSalesError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usdSales]);

  useEffect(() => {
    const check = parseNumericDraft(zigSalesDraft);
    if (check.valid && Math.abs(check.value - zigSales) > 1e-9) {
      setZigSalesDraft(zigSales === 0 ? "" : String(zigSales));
      setZigSalesError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zigSales]);

  // Check optional TinyFish RBZ plugin availability (only offered when configured & enabled)
  useEffect(() => {
    let cancelled = false;
    api
      .listPlugins()
      .then((plugins) => {
        if (cancelled) return;
        const tf = plugins.find((p) => p.id === "tinyfish") ?? null;
        setTinyfishPlugin(tf);
      })
      .catch(() => {
        // Plugin metadata is strictly optional
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleFetchRbzRate() {
    if (!tinyfishPlugin?.env_configured || !tinyfishPlugin?.enabled) return;
    setFetchingRbzRate(true);
    setRbzFetchNote(null);
    try {
      const updated = await api.runTinyFishAgent({
        url: tinyfishPlugin.config.target_url || "https://www.rbz.co.zw",
        goal:
          tinyfishPlugin.config.goal ||
          "Extract the latest published ZiG per USD interbank exchange rate and date.",
      });
      setTinyfishPlugin(updated);
      const summaryText = [
        updated.last_sync?.headline ?? "",
        ...(updated.last_sync?.details.map((d) => `${d.label}: ${d.value}`) ?? []),
        ...(updated.last_sync?.items.map((i) => `${i.title} ${i.subtitle ?? ""}`) ?? []),
      ].join(" ");
      const parsed = updated.last_sync?.ok ? extractRbzExchangeRate(summaryText) : null;
      if (parsed !== null && Number.isFinite(parsed) && parsed > 0) {
        const isoDateMatch = summaryText.match(/\b(\d{4}-\d{2}-\d{2})\b/);
        syncRateDrafts(parsed, taxYear);
        setExchangeRateOrigin("retrieved");
        setExchangeRateSource("RBZ interbank via TinyFish");
        setExchangeRateDate(isoDateMatch?.[1] ?? new Date().toISOString().slice(0, 10));
        setShowRateProvenance(true);
        setRbzFetchNote(`Fetched from RBZ via TinyFish: ${parsed} ZiG/USD (${updated.last_sync?.headline ?? "RBZ"}).`);
        return;
      }
      setRbzFetchNote(
        updated.last_sync?.error ||
          updated.last_sync?.headline ||
          "RBZ source returned no numeric rate — enter the official rate manually."
      );
    } catch (err) {
      setRbzFetchNote(
        extractApiErrorMessage(err, "Couldn't fetch the RBZ rate right now — enter it manually.")
      );
    } finally {
      setFetchingRbzRate(false);
    }
  }

  function syncTaxRules(year: number) {
    try {
      const rules = getTaxRules(year);
      const rate =
        business?.special_qpd_case === "notice58_unregistered_trade"
          ? Number(rules.corporateTaxRate)
          : resolveTaxpayerTaxRate(
              year,
              (business?.taxpayer_category ?? "company_or_trust") as Parameters<typeof resolveTaxpayerTaxRate>[1],
              business?.years_in_operation ?? null,
              business?.manufacturing_export_percent ?? null,
              (business?.special_qpd_case ?? "standard") as Parameters<typeof resolveTaxpayerTaxRate>[4],
              business?.registered_with_zimra ?? true,
              business?.notice58_trade_type ?? null
            );
      setTaxRatePct(rate * 100);
      setAidsLevyPct(Number(rules.aidsLevyRate) * 100);
    } catch {
      setTaxRatePct(null);
      setAidsLevyPct(null);
    }
  }

  useEffect(() => {
    syncTaxRules(taxYear);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taxYear, business]);

  useEffect(() => {
    if (rateInitialized || !reviseInitialized || revisingCalc || !business) return;
    const defaultRate = resolveDefaultExchangeRatePrefill(business);
    if (defaultRate !== null) {
      setExchangeRate(defaultRate);
      setExchangeRateInput(String(defaultRate));
    }
    setRateInitialized(true);
  }, [business, rateInitialized, reviseInitialized, revisingCalc]);

  function syncRateDrafts(rate: number, year = taxYear) {
    setExchangeRate(rate);
    setExchangeRateInput(String(rate));
    syncTaxRules(year);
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
    setUsdSalesDraft(prefill.usdSales === 0 ? "" : String(prefill.usdSales));
    setZigSalesDraft(prefill.zigSales === 0 ? "" : String(prefill.zigSales));
    setUsdSalesError(null);
    setZigSalesError(null);
    setUsdExpenses(prefill.usdExpenses);
    setZigExpenses(prefill.zigExpenses);
    setUsdAdjustments(prefill.usdAdjustments);
    setZigAdjustments(prefill.zigAdjustments);
    syncRateDrafts(prefill.exchangeRate, prefill.taxYear);
    setExchangeRateSource(prefill.exchangeRateSource);
    setExchangeRateDate(prefill.exchangeRateDate);
    setExchangeRateOrigin(prefill.exchangeRateOrigin);
    if (prefill.exchangeRateSource || prefill.exchangeRateDate || prefill.exchangeRateOrigin === "retrieved") {
      setShowRateProvenance(true);
    }
    setAssessedLossUsd(prefill.assessedLossUsd);
    setAssessedLossZig(prefill.assessedLossZig);
    setOtherTaxCreditsUsd(prefill.otherTaxCreditsUsd);
    setOtherTaxCreditsZig(prefill.otherTaxCreditsZig);
    setOtherTaxCreditReference(prefill.otherTaxCreditReference);
    setWithholdingSection80Usd(prefill.withholdingSection80Usd);
    setWithholdingSection80Zig(prefill.withholdingSection80Zig);
    setWithholdingDirectorsFeesUsd(prefill.withholdingDirectorsFeesUsd);
    setWithholdingDirectorsFeesZig(prefill.withholdingDirectorsFeesZig);
    setWithholdingOtherUsd(prefill.withholdingOtherUsd);
    setWithholdingOtherZig(prefill.withholdingOtherZig);
    setWithholdingCreditReference(prefill.withholdingCreditReference);
    setSportsCreditUsd(prefill.sportsCreditUsd);
    setSportsCreditZig(prefill.sportsCreditZig);
    setSportsActivityType(prefill.sportsActivityType);
    setSportsProgrammeName(prefill.sportsProgrammeName);
    setSportsProgrammeRegistrationReference(prefill.sportsProgrammeRegistrationReference);
    setSportsRuralLocation(prefill.sportsRuralLocation);
    setSportsRuralAcademyQualificationConfirmed(prefill.sportsRuralAcademyQualificationConfirmed);
    setSportsExpenditureDate(prefill.sportsExpenditureDate);
    setSportsPriorYearTaxCompliant(prefill.sportsPriorYearTaxCompliant);
    setSportsNssaCompliant(prefill.sportsNssaCompliant);
    setSportsEvidenceReference(prefill.sportsEvidenceReference);
    setSportsCorporateTaxpayerConfirmed(prefill.sportsCorporateTaxpayerConfirmed);
    setSportsExchangeRateSource(prefill.sportsExchangeRateSource);
    setSportsCreditBroughtForwardUsd(prefill.sportsCreditBroughtForwardUsd);
    setSportsCreditBroughtForwardZig(prefill.sportsCreditBroughtForwardZig);
    setSportsCreditBroughtForwardTaxYear(prefill.sportsCreditBroughtForwardTaxYear);
    setSportsCreditBroughtForwardReference(prefill.sportsCreditBroughtForwardReference);
    const hasComputeAdj =
      Object.values(prefill.usdAdjustments).some((v) => v > 0) ||
      Object.values(prefill.zigAdjustments).some((v) => v > 0);
    if (prefill.assessedLossUsd || prefill.assessedLossZig || hasComputeAdj) {
      setShowAdjustments(true);
    }
    if (hasComputeAdj) setShowTaxComputeAdj(true);
    if (
      prefill.otherTaxCreditsUsd ||
      prefill.otherTaxCreditsZig ||
      prefill.sportsCreditUsd ||
      prefill.sportsCreditZig ||
      prefill.sportsCreditBroughtForwardUsd ||
      prefill.sportsCreditBroughtForwardZig
    ) {
      setShowCreditsSection(true);
    }
    if (
      prefill.withholdingSection80Usd ||
      prefill.withholdingSection80Zig ||
      prefill.withholdingDirectorsFeesUsd ||
      prefill.withholdingDirectorsFeesZig ||
      prefill.withholdingOtherUsd ||
      prefill.withholdingOtherZig ||
      prefill.withholdingCreditsUsd ||
      prefill.withholdingCreditsZig
    ) {
      setShowWhtSection(true);
    }
    setCarryConfirmedPayment(prefill.confirmedPayment !== null);
    setRateInitialized(true);
    setInputsInitialized(true);
    setQuarterInitialized(true);
    setError("");
  }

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

  useEffect(() => {
    if (!wantRevise || reviseInitialized || !calculations) return;
    const targetYear = paramTaxYear ?? taxYear;
    const targetQuarter = paramQuarter ?? quarter;
    const match = calculations.find(
      (c) => c.tax_year === targetYear && c.quarter === targetQuarter && (c.status ?? "active") === "active"
    );
    if (match) {
      enterReviseMode(match);
    }
    setReviseInitialized(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantRevise, reviseInitialized, calculations]);

  useEffect(() => {
    if (calculations && calculations.length > 0 && !inputsInitialized && reviseInitialized) {
      const latestRecord =
        calculations.find((c) => (c.status ?? "active") === "active") ?? calculations[0];
      const latest = latestRecord.input_json;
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
      setOtherTaxCreditsUsd(latest.other_tax_credits_usd ?? 0);
      setOtherTaxCreditsZig(latest.other_tax_credits_zig ?? 0);
      setOtherTaxCreditReference(latest.other_tax_credit_reference ?? "");

      const resolvedLatestWht = resolveWithholdingBreakdown(latest);
      setWithholdingSection80Usd(resolvedLatestWht.section80Usd);
      setWithholdingSection80Zig(resolvedLatestWht.section80Zig);
      setWithholdingDirectorsFeesUsd(resolvedLatestWht.directorsUsd);
      setWithholdingDirectorsFeesZig(resolvedLatestWht.directorsZig);
      setWithholdingOtherUsd(resolvedLatestWht.otherUsd);
      setWithholdingOtherZig(resolvedLatestWht.otherZig);
      setWithholdingCreditReference(latest.withholding_credit_reference ?? "");

      const hasComputeAdj =
        Object.values(latestUsdAdj).some((v) => v > 0) ||
        Object.values(latestZigAdj).some((v) => v > 0);
      if (latest.assessed_loss_usd || latest.assessed_loss_zig || hasComputeAdj) {
        setShowAdjustments(true);
      }
      if (hasComputeAdj) setShowTaxComputeAdj(true);
      if ((latest.other_tax_credits_usd ?? 0) > 0 || (latest.other_tax_credits_zig ?? 0) > 0) {
        setShowCreditsSection(true);
      }
      if (resolvedLatestWht.totalUsd > 0 || resolvedLatestWht.totalZig > 0) {
        setShowWhtSection(true);
      }
      setInputsInitialized(true);
    }
  }, [calculations, inputsInitialized, reviseInitialized]);

  useEffect(() => {
    if (calculations && !quarterInitialized) {
      const usedQuarters = new Set(
        calculations
          .filter((c) => c.tax_year === taxYear && (c.status ?? "active") === "active")
          .map((c) => c.quarter)
      );
      const nextQuarter = [1, 2, 3, 4].find((q) => !usedQuarters.has(q));
      if (nextQuarter) setQuarter(nextQuarter);
      setQuarterInitialized(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calculations, quarterInitialized]);

  const duplicateCalc = useMemo(() => {
    if (!calculations) return null;
    return (
      calculations.find(
        (c) => c.tax_year === taxYear && c.quarter === quarter && (c.status ?? "active") === "active"
      ) ?? null
    );
  }, [calculations, taxYear, quarter]);

  const blockingDuplicate =
    duplicateCalc && duplicateCalc.id !== revisingCalc?.id ? duplicateCalc : null;

  async function deleteDuplicate() {
    if (!blockingDuplicate) return;
    setDeletingDuplicate(true);
    setError("");
    try {
      const hasPayments =
        blockingDuplicate.payment_confirmed_at !== null ||
        (blockingDuplicate.payments?.length ?? 0) > 0;
      if (hasPayments) {
        const voided = await api.voidCalculation(businessId, blockingDuplicate.id);
        setCalculations((prev) => prev?.map((c) => (c.id === voided.id ? voided : c)) ?? null);
      } else {
        await api.deleteCalculation(businessId, blockingDuplicate.id);
        setCalculations((prev) => prev?.filter((c) => c.id !== blockingDuplicate.id) ?? null);
      }
    } catch (err) {
      setError(
        extractApiErrorMessage(err, "Couldn't clear that calculation. Try again in a moment.")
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

  const totalDeductionsUsd =
    usdExpenses.cost_of_sales +
    usdExpenses.salaries +
    usdExpenses.other_expenses +
    usdExpenses.capital_allowances;
  const totalDeductionsZig =
    zigExpenses.cost_of_sales +
    zigExpenses.salaries +
    zigExpenses.other_expenses +
    zigExpenses.capital_allowances;

  const withholdingCreditsUsd =
    withholdingSection80Usd + withholdingDirectorsFeesUsd + withholdingOtherUsd;
  const withholdingCreditsZig =
    withholdingSection80Zig + withholdingDirectorsFeesZig + withholdingOtherZig;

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
        otherTaxCreditsUsd,
        otherTaxCreditsZig,
        otherTaxCreditReference,
        withholdingCreditsUsd,
        withholdingCreditsZig,
        withholdingSection80Usd,
        withholdingSection80Zig,
        withholdingDirectorsFeesUsd,
        withholdingDirectorsFeesZig,
        withholdingOtherUsd,
        withholdingOtherZig,
        withholdingCreditReference,
        sportsCreditUsd,
        sportsCreditZig,
        sportsActivityType: sportsActivityType || undefined,
        sportsProgrammeName,
        sportsProgrammeRegistrationReference,
        sportsRuralLocation,
        sportsRuralAcademyQualificationConfirmed,
        sportsExpenditureDate,
        sportsPriorYearTaxCompliant,
        sportsNssaCompliant,
        sportsEvidenceReference,
        sportsCorporateTaxpayerConfirmed,
        sportsExchangeRateSource,
        sportsCreditBroughtForwardUsd,
        sportsCreditBroughtForwardZig,
        sportsCreditBroughtForwardTaxYear,
        sportsCreditBroughtForwardReference,
        taxpayerCategory: (business?.taxpayer_category ?? "company_or_trust") as NonNullable<
          typeof business
        >["taxpayer_category"],
        specialQpdCase: (business?.special_qpd_case ?? "standard") as NonNullable<
          typeof business
        >["special_qpd_case"],
        registeredWithZimra: business?.registered_with_zimra ?? true,
        notice58TradeType: business?.notice58_trade_type ?? null,
        yearsInOperation: business?.years_in_operation ?? null,
        manufacturingExportPercent: business?.manufacturing_export_percent ?? null,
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
      otherTaxCreditsUsd,
      otherTaxCreditsZig,
      otherTaxCreditReference,
      withholdingCreditsUsd,
      withholdingCreditsZig,
      withholdingSection80Usd,
      withholdingSection80Zig,
      withholdingDirectorsFeesUsd,
      withholdingDirectorsFeesZig,
      withholdingOtherUsd,
      withholdingOtherZig,
      withholdingCreditReference,
      sportsCreditUsd,
      sportsCreditZig,
      sportsActivityType,
      sportsProgrammeName,
      sportsProgrammeRegistrationReference,
      sportsRuralLocation,
      sportsRuralAcademyQualificationConfirmed,
      sportsExpenditureDate,
      sportsPriorYearTaxCompliant,
      sportsNssaCompliant,
      sportsEvidenceReference,
      sportsCorporateTaxpayerConfirmed,
      sportsExchangeRateSource,
      sportsCreditBroughtForwardUsd,
      sportsCreditBroughtForwardZig,
      sportsCreditBroughtForwardTaxYear,
      sportsCreditBroughtForwardReference,
      business,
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
  const yearError = yearValid ? null : "Enter a valid four-digit tax year between 2000 and 2100.";

  const salesError =
    usdSalesError ||
    zigSalesError ||
    !Number.isFinite(usdSales) ||
    !Number.isFinite(zigSales) ||
    usdSales < 0 ||
    zigSales < 0
      ? "Sales figures must be valid numbers of 0 or greater."
      : null;

  const isNotice58 = business?.special_qpd_case === "notice58_unregistered_trade";
  const effectiveExchangeRate = resolveEffectiveExchangeRate(exchangeRate, business, isNotice58);
  const rateDraftInvalid = exchangeRateInput.trim() !== "" && exchangeRate === null;

  const rateError =
    rateDraftInvalid
      ? "Exchange rate must be a valid number greater than zero."
      : !isNotice58 && (exchangeRate === null || !Number.isFinite(exchangeRate) || exchangeRate <= 0)
        ? "Enter the quarterly average auction exchange rate before calculating."
        : taxRatePct === null || aidsLevyPct === null
          ? "Tax rules are not configured for this year."
          : null;

  const hasInvalidPairInput = Object.keys(invalidPairFields).length > 0;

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
    if (otherTaxCreditsUsd + otherTaxCreditsZig > 0 && !otherTaxCreditReference.trim()) {
      return "Enter the statutory or double-taxation relief reference for eligible pre-levy tax credits.";
    }
    if (withholdingCreditsUsd + withholdingCreditsZig > 0 && !withholdingCreditReference.trim()) {
      return "Enter the withholding certificate or official statement reference.";
    }
    if (taxYear >= 2026 && sportsCreditZig > 0 && !sportsExchangeRateSource.trim()) {
      return "Enter the exchange-rate source used to convert ZiG Section 13C expenditure against the US$10,000 cap.";
    }
    return null;
  })();

  const effectiveIncomeBlocked = isNotice58 ? false : incomeBlocked;

  const blockingReason = loadError
    ? loadError
    : yearError
    ? yearError
    : blockingDuplicate
    ? `QPD${quarter} for ${taxYear} already exists — click "Load values to revise" or delete it above.`
    : effectiveIncomeBlocked
    ? "Waiting for monthly income figures to finish loading or finish editing."
    : hasInvalidPairInput
    ? "Fix the negative or invalid numeric amounts highlighted above."
    : salesError
    ? salesError
    : rateError
    ? rateError
    : adjustmentError
    ? adjustmentError
    : !livePreview.ok
    ? livePreview.reason
    : null;

  const canSubmit = !blockingReason;

  const validationItems = useMemo(
    () =>
      buildValidationSummaryItems({
        loadError: loadError || null,
        yearError,
        hasBlockingDuplicate: Boolean(blockingDuplicate),
        quarter,
        taxYear,
        effectiveIncomeBlocked,
        hasInvalidPairInput,
        salesError,
        rateError,
        adjustmentError,
        otherTaxCreditsTotal: otherTaxCreditsUsd + otherTaxCreditsZig,
        otherTaxCreditReference,
        withholdingCreditsTotal: withholdingCreditsUsd + withholdingCreditsZig,
        withholdingCreditReference,
        sportsCreditZig,
        sportsExchangeRateSource,
        livePreviewOk: livePreview.ok,
        livePreviewReason: livePreview.ok ? null : livePreview.reason,
      }),
    [
      loadError,
      yearError,
      blockingDuplicate,
      quarter,
      taxYear,
      effectiveIncomeBlocked,
      hasInvalidPairInput,
      salesError,
      rateError,
      adjustmentError,
      otherTaxCreditsUsd,
      otherTaxCreditsZig,
      otherTaxCreditReference,
      withholdingCreditsUsd,
      withholdingCreditsZig,
      withholdingCreditReference,
      sportsCreditZig,
      sportsExchangeRateSource,
      livePreview,
    ]
  );

  const showValidationAlert =
    validationItems.length > 0 &&
    (submitAttempted ||
      rateDraftInvalid ||
      Boolean(usdSalesError) ||
      Boolean(zigSalesError) ||
      hasInvalidPairInput ||
      Boolean(adjustmentError));

  const draftStorageKey = buildQpdDraftStorageKey(businessId, taxYear, quarter);

  function buildCurrentDraft(): QpdFormDraft {
    return {
      version: QPD_DRAFT_VERSION,
      savedAt: new Date().toISOString(),
      quarterLabel,
      usdSales,
      zigSales,
      usdSalesDraft,
      zigSalesDraft,
      usdExpenses,
      zigExpenses,
      usdAdjustments,
      zigAdjustments,
      exchangeRateInput,
      exchangeRateSource,
      exchangeRateDate,
      exchangeRateOrigin,
      assessedLossUsd,
      assessedLossZig,
      otherTaxCreditsUsd,
      otherTaxCreditsZig,
      otherTaxCreditReference,
      withholdingSection80Usd,
      withholdingSection80Zig,
      withholdingDirectorsFeesUsd,
      withholdingDirectorsFeesZig,
      withholdingOtherUsd,
      withholdingOtherZig,
      withholdingCreditReference,
      sportsCreditUsd,
      sportsCreditZig,
      sportsActivityType,
      sportsProgrammeName,
      sportsProgrammeRegistrationReference,
      sportsRuralLocation,
      sportsRuralAcademyQualificationConfirmed,
      sportsExpenditureDate,
      sportsPriorYearTaxCompliant,
      sportsNssaCompliant,
      sportsEvidenceReference,
      sportsCorporateTaxpayerConfirmed,
      sportsExchangeRateSource,
      sportsCreditBroughtForwardUsd,
      sportsCreditBroughtForwardZig,
      sportsCreditBroughtForwardTaxYear,
      sportsCreditBroughtForwardReference,
    };
  }

  function applyDraftToForm(draft: QpdFormDraft) {
    setQuarterLabel(draft.quarterLabel);
    setUsdSales(draft.usdSales);
    setZigSales(draft.zigSales);
    setUsdSalesDraft(draft.usdSalesDraft || (draft.usdSales > 0 ? String(draft.usdSales) : ""));
    setZigSalesDraft(draft.zigSalesDraft || (draft.zigSales > 0 ? String(draft.zigSales) : ""));
    setUsdSalesError(null);
    setZigSalesError(null);
    setUsdExpenses({ ...emptyExpenses(), ...draft.usdExpenses });
    setZigExpenses({ ...emptyExpenses(), ...draft.zigExpenses });
    setUsdAdjustments({ ...emptyAdjustments(), ...draft.usdAdjustments });
    setZigAdjustments({ ...emptyAdjustments(), ...draft.zigAdjustments });
    if (draft.exchangeRateInput.trim() !== "") {
      const parsedRate = Number(draft.exchangeRateInput);
      setExchangeRateInput(draft.exchangeRateInput);
      setExchangeRate(Number.isFinite(parsedRate) && parsedRate > 0 ? parsedRate : null);
    }
    setExchangeRateSource(draft.exchangeRateSource ?? "");
    setExchangeRateDate(draft.exchangeRateDate ?? "");
    setExchangeRateOrigin(draft.exchangeRateOrigin === "retrieved" ? "retrieved" : "user_entered");
    if (
      (draft.exchangeRateSource ?? "").trim() !== "" ||
      (draft.exchangeRateDate ?? "").trim() !== "" ||
      draft.exchangeRateOrigin === "retrieved"
    ) {
      setShowRateProvenance(true);
    }
    setAssessedLossUsd(draft.assessedLossUsd);
    setAssessedLossZig(draft.assessedLossZig);
    setOtherTaxCreditsUsd(draft.otherTaxCreditsUsd);
    setOtherTaxCreditsZig(draft.otherTaxCreditsZig);
    setOtherTaxCreditReference(draft.otherTaxCreditReference);
    setWithholdingSection80Usd(draft.withholdingSection80Usd);
    setWithholdingSection80Zig(draft.withholdingSection80Zig);
    setWithholdingDirectorsFeesUsd(draft.withholdingDirectorsFeesUsd);
    setWithholdingDirectorsFeesZig(draft.withholdingDirectorsFeesZig);
    setWithholdingOtherUsd(draft.withholdingOtherUsd);
    setWithholdingOtherZig(draft.withholdingOtherZig);
    setWithholdingCreditReference(draft.withholdingCreditReference);
    setSportsCreditUsd(draft.sportsCreditUsd);
    setSportsCreditZig(draft.sportsCreditZig);
    setSportsActivityType(draft.sportsActivityType);
    setSportsProgrammeName(draft.sportsProgrammeName);
    setSportsProgrammeRegistrationReference(draft.sportsProgrammeRegistrationReference);
    setSportsRuralLocation(draft.sportsRuralLocation);
    setSportsRuralAcademyQualificationConfirmed(draft.sportsRuralAcademyQualificationConfirmed);
    setSportsExpenditureDate(draft.sportsExpenditureDate);
    setSportsPriorYearTaxCompliant(draft.sportsPriorYearTaxCompliant);
    setSportsNssaCompliant(draft.sportsNssaCompliant);
    setSportsEvidenceReference(draft.sportsEvidenceReference);
    setSportsCorporateTaxpayerConfirmed(draft.sportsCorporateTaxpayerConfirmed);
    setSportsExchangeRateSource(draft.sportsExchangeRateSource);
    setSportsCreditBroughtForwardUsd(draft.sportsCreditBroughtForwardUsd);
    setSportsCreditBroughtForwardZig(draft.sportsCreditBroughtForwardZig);
    setSportsCreditBroughtForwardTaxYear(draft.sportsCreditBroughtForwardTaxYear);
    setSportsCreditBroughtForwardReference(draft.sportsCreditBroughtForwardReference);

    const hasAdj =
      draft.assessedLossUsd > 0 ||
      draft.assessedLossZig > 0 ||
      Object.values(draft.usdAdjustments).some((v) => v > 0) ||
      Object.values(draft.zigAdjustments).some((v) => v > 0);
    if (hasAdj) setShowAdjustments(true);
    if (
      Object.values(draft.usdAdjustments).some((v) => v > 0) ||
      Object.values(draft.zigAdjustments).some((v) => v > 0)
    ) {
      setShowTaxComputeAdj(true);
    }
    if (
      draft.otherTaxCreditsUsd > 0 ||
      draft.otherTaxCreditsZig > 0 ||
      draft.sportsCreditUsd > 0 ||
      draft.sportsCreditZig > 0 ||
      draft.sportsCreditBroughtForwardUsd > 0 ||
      draft.sportsCreditBroughtForwardZig > 0
    ) {
      setShowCreditsSection(true);
    }
    if (
      draft.withholdingSection80Usd > 0 ||
      draft.withholdingSection80Zig > 0 ||
      draft.withholdingDirectorsFeesUsd > 0 ||
      draft.withholdingDirectorsFeesZig > 0 ||
      draft.withholdingOtherUsd > 0 ||
      draft.withholdingOtherZig > 0
    ) {
      setShowWhtSection(true);
    }
  }

  function discardSavedDraft() {
    try {
      window.localStorage.removeItem(draftStorageKey);
    } catch {
      // Ignore storage failures
    }
    setRestoredDraftInfo(null);
    setQuarterLabel("");
    setUsdSales(0);
    setZigSales(0);
    setUsdSalesDraft("");
    setZigSalesDraft("");
    setUsdSalesError(null);
    setZigSalesError(null);
    setUsdExpenses(emptyExpenses());
    setZigExpenses(emptyExpenses());
    setUsdAdjustments(emptyAdjustments());
    setZigAdjustments(emptyAdjustments());
    const defaultRate = resolveDefaultExchangeRatePrefill(business);
    setExchangeRate(defaultRate);
    setExchangeRateInput(defaultRate !== null ? String(defaultRate) : "");
    setExchangeRateSource("");
    setExchangeRateDate("");
    setExchangeRateOrigin("user_entered");
    setShowRateProvenance(false);
    setAssessedLossUsd(0);
    setAssessedLossZig(0);
    setOtherTaxCreditsUsd(0);
    setOtherTaxCreditsZig(0);
    setOtherTaxCreditReference("");
    setWithholdingSection80Usd(0);
    setWithholdingSection80Zig(0);
    setWithholdingDirectorsFeesUsd(0);
    setWithholdingDirectorsFeesZig(0);
    setWithholdingOtherUsd(0);
    setWithholdingOtherZig(0);
    setWithholdingCreditReference("");
    clearSection13cFields();
    setSubmitAttempted(false);
    setError("");
  }

  function focusValidationSection(sectionId: string) {
    if (sectionId === "credits") setShowCreditsSection(true);
    if (sectionId === "withholding") setShowWhtSection(true);
    if (sectionId === "adjustments") setShowAdjustments(true);
    window.requestAnimationFrame(() => {
      const container = document.getElementById(sectionId);
      if (!container) return;
      container.scrollIntoView({ behavior: "smooth", block: "start" });
      const firstInput = container.querySelector<HTMLElement>(
        "input:not([disabled]), select:not([disabled]), textarea:not([disabled])"
      );
      firstInput?.focus({ preventScroll: true });
    });
  }

  useEffect(() => {
    if (wantRevise || revisingCalc || blockingDuplicate || !business || !rateInitialized || !quarterInitialized) {
      return;
    }
    if (calculations === null) return;
    if (calculations.length > 0 && !inputsInitialized) return;
    if (checkedDraftKeysRef.current.has(draftStorageKey)) return;
    checkedDraftKeysRef.current.add(draftStorageKey);

    try {
      const parsed = parseQpdFormDraft(window.localStorage.getItem(draftStorageKey));
      const defaultRate = resolveDefaultExchangeRatePrefill(business);
      const defaultRateStr = defaultRate !== null ? String(defaultRate) : "";
      if (parsed && isMeaningfulQpdDraft(parsed, defaultRateStr)) {
        applyDraftToForm(parsed);
        setRestoredDraftInfo({
          key: draftStorageKey,
          savedAt: parsed.savedAt,
          usd: parsed.usdSales,
          zig: parsed.zigSales,
        });
      }
    } catch {
      // Ignore storage access errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    draftStorageKey,
    wantRevise,
    revisingCalc,
    blockingDuplicate,
    business,
    calculations,
    inputsInitialized,
    rateInitialized,
    quarterInitialized,
  ]);

  useEffect(() => {
    if (
      wantRevise ||
      revisingCalc ||
      blockingDuplicate ||
      calculating ||
      !business ||
      !rateInitialized ||
      !quarterInitialized ||
      !checkedDraftKeysRef.current.has(draftStorageKey)
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      try {
        const snapshot = buildCurrentDraft();
        const defaultRate = resolveDefaultExchangeRatePrefill(business);
        const defaultRateStr = defaultRate !== null ? String(defaultRate) : "";
        if (isMeaningfulQpdDraft(snapshot, defaultRateStr)) {
          window.localStorage.setItem(draftStorageKey, JSON.stringify(snapshot));
        } else {
          window.localStorage.removeItem(draftStorageKey);
        }
      } catch {
        // Ignore storage quota errors
      }
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    draftStorageKey,
    wantRevise,
    revisingCalc,
    blockingDuplicate,
    calculating,
    business,
    rateInitialized,
    quarterInitialized,
    quarterLabel,
    usdSales,
    zigSales,
    usdSalesDraft,
    zigSalesDraft,
    usdExpenses,
    zigExpenses,
    usdAdjustments,
    zigAdjustments,
    exchangeRateInput,
    exchangeRateSource,
    exchangeRateDate,
    exchangeRateOrigin,
    assessedLossUsd,
    assessedLossZig,
    otherTaxCreditsUsd,
    otherTaxCreditsZig,
    otherTaxCreditReference,
    withholdingSection80Usd,
    withholdingSection80Zig,
    withholdingDirectorsFeesUsd,
    withholdingDirectorsFeesZig,
    withholdingOtherUsd,
    withholdingOtherZig,
    withholdingCreditReference,
    sportsCreditUsd,
    sportsCreditZig,
    sportsActivityType,
    sportsProgrammeName,
    sportsProgrammeRegistrationReference,
    sportsRuralLocation,
    sportsRuralAcademyQualificationConfirmed,
    sportsExpenditureDate,
    sportsPriorYearTaxCompliant,
    sportsNssaCompliant,
    sportsEvidenceReference,
    sportsCorporateTaxpayerConfirmed,
    sportsExchangeRateSource,
    sportsCreditBroughtForwardUsd,
    sportsCreditBroughtForwardZig,
    sportsCreditBroughtForwardTaxYear,
    sportsCreditBroughtForwardReference,
  ]);

  async function runCalculation(e: React.FormEvent) {
    e.preventDefault();
    setSubmitAttempted(true);
    if (blockingDuplicate) {
      setError("Load the existing calculation to revise, or delete it before recalculating.");
      validationSummaryRef.current?.focus();
      return;
    }
    if (!canSubmit) {
      setError(blockingReason || "Check your inputs before submitting.");
      if (validationItems[0]) {
        focusValidationSection(validationItems[0].sectionId);
      } else {
        validationSummaryRef.current?.focus();
      }
      return;
    }
    const submitExchangeRate = effectiveExchangeRate;
    if (submitExchangeRate === null || !Number.isFinite(submitExchangeRate) || submitExchangeRate <= 0) {
      setError("Enter the quarterly average auction exchange rate before calculating.");
      focusValidationSection("exchange-rate");
      return;
    }
    const resolvedBroughtForwardTaxYear = resolveBroughtForwardTaxYear(
      taxYear,
      sportsCreditBroughtForwardUsd,
      sportsCreditBroughtForwardZig,
      sportsCreditBroughtForwardTaxYear
    );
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
        exchange_rate: submitExchangeRate,
        exchange_rate_source: exchangeRateSource.trim() || null,
        exchange_rate_date: exchangeRateDate.trim() || null,
        exchange_rate_origin: exchangeRateOrigin,
        assessed_loss_usd: assessedLossUsd,
        assessed_loss_zig: assessedLossZig,
        other_tax_credits_usd: otherTaxCreditsUsd,
        other_tax_credits_zig: otherTaxCreditsZig,
        other_tax_credit_reference: otherTaxCreditReference.trim() || null,
        withholding_credits_usd: withholdingCreditsUsd,
        withholding_credits_zig: withholdingCreditsZig,
        withholding_section80_usd: withholdingSection80Usd,
        withholding_section80_zig: withholdingSection80Zig,
        withholding_directors_fees_usd: withholdingDirectorsFeesUsd,
        withholding_directors_fees_zig: withholdingDirectorsFeesZig,
        withholding_other_usd: withholdingOtherUsd,
        withholding_other_zig: withholdingOtherZig,
        withholding_credit_reference: withholdingCreditReference.trim() || null,
        sports_expenditure_credit_usd: taxYear >= 2026 ? sportsCreditUsd : 0,
        sports_expenditure_credit_zig: taxYear >= 2026 ? sportsCreditZig : 0,
        sports_activity_type: sportsActivityType || null,
        sports_programme_name: sportsProgrammeName.trim() || null,
        sports_programme_registration_reference: sportsProgrammeRegistrationReference.trim() || null,
        sports_rural_location: sportsRuralLocation.trim() || null,
        sports_rural_academy_qualification_confirmed: sportsRuralAcademyQualificationConfirmed,
        sports_expenditure_date: sportsExpenditureDate || null,
        sports_prior_year_tax_compliant: sportsPriorYearTaxCompliant,
        sports_nssa_compliant: sportsNssaCompliant,
        sports_evidence_reference: sportsEvidenceReference.trim() || null,
        sports_corporate_taxpayer_confirmed: sportsCorporateTaxpayerConfirmed,
        sports_exchange_rate_source: sportsCreditZig > 0 ? sportsExchangeRateSource.trim() : null,
        sports_credit_brought_forward_usd: sportsCreditBroughtForwardUsd,
        sports_credit_brought_forward_zig: sportsCreditBroughtForwardZig,
        sports_credit_brought_forward_tax_year: resolvedBroughtForwardTaxYear,
        sports_credit_brought_forward_reference: sportsCreditBroughtForwardReference.trim() || null,
        ...(revisingCalc ? { carry_confirmed_payment: carryConfirmedPayment } : {}),
      };

      const created = await api.createCalculation(businessId, payload);

      if (
        revisingCalc &&
        revisingCalc.payment_confirmed_at !== null &&
        carryConfirmedPayment &&
        created.payment_confirmed_at === null
      ) {
        await api.confirmActualPayment(businessId, created.id, {
          actual_usd_paid: revisingCalc.actual_usd_paid ?? 0,
          actual_zig_paid: revisingCalc.actual_zig_paid ?? 0,
        });
      }

      try {
        window.localStorage.removeItem(draftStorageKey);
      } catch {
        // Ignore storage failures
      }
      setRestoredDraftInfo(null);
      router.push(`/dashboard/${businessId}`);
    } catch (err) {
      setError(
        extractApiErrorMessage(err, "Couldn't run that calculation. Check the figures and try again.")
      );
      setCalculating(false);
    }
  }

  const preferManualWhenMismatch = useMemo(() => {
    if (revisingCalc) {
      return {
        key: revisingCalc.id,
        usd: revisingCalc.input_json.usd_sales,
        zig: revisingCalc.input_json.zig_sales,
      };
    }
    if (restoredDraftInfo && (restoredDraftInfo.usd > 0 || restoredDraftInfo.zig > 0)) {
      return {
        key: `draft:${restoredDraftInfo.key}`,
        usd: restoredDraftInfo.usd,
        zig: restoredDraftInfo.zig,
      };
    }
    return null;
  }, [revisingCalc, restoredDraftInfo]);

  const pageTitle = revisingCalc ? `Revise ${revisingCalc.quarter_label}` : "New QPD calculation";

  if (!business && !loadError) {
    return (
      <main className="min-h-screen bg-paper">
        <TopBar />
        <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
          <div className="space-y-6">
            <div className="h-4 w-52 animate-pulse rounded bg-surface-2" />
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-2">
                <div className="h-3 w-28 animate-pulse rounded bg-surface-2" />
                <div className="h-8 w-64 animate-pulse rounded bg-surface-2" />
              </div>
              <div className="h-9 w-20 animate-pulse rounded border border-line bg-surface" />
            </div>
            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
              <div className="space-y-5">
                <div className="h-56 animate-pulse rounded-lg border border-line bg-surface" />
                <div className="h-64 animate-pulse rounded-lg border border-line bg-surface" />
              </div>
              <div className="h-80 animate-pulse rounded-lg border border-line bg-surface" />
            </div>
          </div>
        </div>
      </main>
    );
  }

  const classificationWarning = business
    ? getTaxpayerClassificationWarning({
        taxpayerCategory: business.taxpayer_category ?? "company_or_trust",
        specialQpdCase: business.special_qpd_case ?? "standard",
        registeredWithZimra: business.registered_with_zimra ?? true,
        yearsInOperation: business.years_in_operation,
        manufacturingExportPercent: business.manufacturing_export_percent,
      })
    : null;

  const section13cIneligibleReason =
    business?.taxpayer_category === "individual_trade"
      ? "Section 13C sports development tax credits apply only to qualifying corporate entities, not individual trades."
      : !(business?.registered_with_zimra ?? true)
        ? "Section 13C sports development tax credits require a ZIMRA-registered corporate taxpayer."
        : null;
  const hasAnySection13cAmounts =
    sportsCreditUsd > 0 ||
    sportsCreditZig > 0 ||
    sportsCreditBroughtForwardUsd > 0 ||
    sportsCreditBroughtForwardZig > 0;

  function clearSection13cFields() {
    setSportsCreditUsd(0);
    setSportsCreditZig(0);
    setSportsActivityType("");
    setSportsProgrammeName("");
    setSportsProgrammeRegistrationReference("");
    setSportsRuralLocation("");
    setSportsRuralAcademyQualificationConfirmed(false);
    setSportsExpenditureDate("");
    setSportsPriorYearTaxCompliant(false);
    setSportsNssaCompliant(false);
    setSportsEvidenceReference("");
    setSportsCorporateTaxpayerConfirmed(false);
    setSportsExchangeRateSource("");
    setSportsCreditBroughtForwardUsd(0);
    setSportsCreditBroughtForwardZig(0);
    setSportsCreditBroughtForwardTaxYear(null);
    setSportsCreditBroughtForwardReference("");
  }

  const quarterMeta = QUARTER_OPTIONS.find((q) => q.value === quarter) ?? QUARTER_OPTIONS[0];
  const rbzHelperAvailable = Boolean(tinyfishPlugin?.env_configured && tinyfishPlugin?.enabled);
  const previewSportsEligibleUsd = livePreview.ok ? (livePreview.result.sports_credit_eligible_usd ?? 0) : 0;
  const previewSportsEligibleZig = livePreview.ok ? (livePreview.result.sports_credit_eligible_zig ?? 0) : 0;
  const previewSportsAppliedUsd = livePreview.ok ? (livePreview.result.sports_credit_applied_usd ?? 0) : 0;
  const previewSportsAppliedZig = livePreview.ok ? (livePreview.result.sports_credit_applied_zig ?? 0) : 0;
  const previewSportsCarryUsd = livePreview.ok ? (livePreview.result.sports_credit_carried_forward_usd ?? 0) : 0;
  const previewSportsCarryZig = livePreview.ok ? (livePreview.result.sports_credit_carried_forward_zig ?? 0) : 0;
  const previewSportsLossUsd = livePreview.ok ? (livePreview.result.sports_credit_added_to_assessed_loss_usd ?? 0) : 0;
  const previewSportsLossZig = livePreview.ok ? (livePreview.result.sports_credit_added_to_assessed_loss_zig ?? 0) : 0;

  return (
    <main className="min-h-screen bg-paper">
      <TopBar />
      <div className="mx-auto max-w-5xl px-4 pb-28 pt-8 sm:px-6 sm:pb-28 sm:pt-10 lg:pb-10">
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
            {business && (
              <p className="mt-1.5 font-mono text-xs text-ink-faint">
                {TAXPAYER_CATEGORY_SHORT_LABELS[business.taxpayer_category ?? "company_or_trust"]}
                {SPECIAL_CASE_SHORT_LABELS[business.special_qpd_case ?? "standard"]
                  ? ` · ${SPECIAL_CASE_SHORT_LABELS[business.special_qpd_case ?? "standard"]}`
                  : ""}
                {" · "}
                {business.special_qpd_case === "notice58_unregistered_trade"
                  ? "Fixed USD per QPD"
                  : `${Number(((taxRatePct ?? (business.default_tax_rate ?? 0.25) * 100)).toFixed(2))}% tax + ${Number(((aidsLevyPct ?? (business.default_aids_levy_rate ?? 0.03) * 100)).toFixed(2))}% AIDS levy`}
              </p>
            )}
          </div>
          <Link
            href={`/dashboard/${businessId}`}
            className="inline-flex h-9 shrink-0 items-center rounded-md border border-line px-3 text-sm font-medium text-ink-soft transition hover:bg-surface hover:text-ink"
          >
            Cancel
          </Link>
        </div>

        {classificationWarning && (
          <div
            className={`mt-4 rounded-md border px-4 py-2.5 text-xs ${
              classificationWarning.level === "warning"
                ? "border-zig/40 bg-zig-soft text-ink"
                : "border-line bg-surface-2 text-ink-soft"
            }`}
          >
            <span className="font-semibold">Classification review: </span>
            {classificationWarning.message}
          </div>
        )}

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
              onClick={() => {
                setRevisingCalc(null);
                const defaultRate = resolveDefaultExchangeRatePrefill(business);
                setExchangeRate(defaultRate);
                setExchangeRateInput(defaultRate !== null ? String(defaultRate) : "");
              }}
              className="text-xs font-semibold text-ink underline decoration-line underline-offset-4 hover:text-seal"
            >
              Switch to new run
            </button>
          </div>
        )}

        {isNotice58 ? (
          <InPageNavigation sections={[{ id: "period", label: "Period" }, { id: "optional-records", label: "Optional records" }]} />
        ) : (
          <InPageNavigation
            sections={[
              { id: "period", label: "Period" },
              { id: "exchange-rate", label: "Exchange rate" },
              { id: "income", label: "Income" },
              { id: "deductions", label: "Deductions" },
              { id: "credits", label: "Tax credits" },
              { id: "withholding", label: "Withholding" },
              { id: "adjustments", label: "Adjustments" },
            ]}
          />
        )}
        {restoredDraftInfo && restoredDraftInfo.key === draftStorageKey && !revisingCalc && (
          <div
            role="status"
            className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-seal/40 bg-seal-soft px-3.5 py-2.5 text-xs text-ink"
          >
            <div>
              <span className="font-semibold">Unsaved draft restored — review before saving.</span>
              {restoredDraftInfo.savedAt && (
                <span className="ml-2 font-mono text-[11px] text-ink-soft">
                  Saved locally {formatDateTime(restoredDraftInfo.savedAt)}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={discardSavedDraft}
              className="shrink-0 rounded border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink transition hover:border-danger hover:text-danger"
            >
              Discard draft
            </button>
          </div>
        )}

        {showValidationAlert && (
          <div
            ref={validationSummaryRef}
            tabIndex={-1}
            role="alert"
            className="mt-3 rounded-md border border-danger/40 bg-danger-soft px-3.5 py-3 text-xs text-danger outline-none"
          >
            <p className="font-semibold">
              Review {validationItems.length} {validationItems.length === 1 ? "item" : "items"} before calculating:
            </p>
            <ul className="mt-1.5 space-y-1">
              {validationItems.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => focusValidationSection(item.sectionId)}
                    className="text-left underline decoration-danger/50 underline-offset-2 hover:text-ink"
                  >
                    <span className="font-semibold">{item.label}:</span> {item.message}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {!showValidationAlert && blockingReason && !error && (
          <div role="status" className="mt-3 rounded-md border border-zig/30 bg-zig-soft px-3 py-2.5 text-xs text-ink-soft">
            <span className="font-semibold text-ink">Before you calculate: </span>{blockingReason}
          </div>
        )}
        <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <form id="qpd-calculation-form" noValidate onSubmit={runCalculation} className="space-y-5">
            <SectionCard
              id="period"
              eyebrow="Period"
              description="Select the tax year and quarter first. Twelve C uses the selected statutory instalment and carries forward confirmed payments."
              badge={
                !isNotice58 ? (
                  <span className="rounded border border-line bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-ink-soft">
                    QPD{quarter}: {quarterMeta.inst} instalment &middot; {quarterMeta.cum} cum.
                  </span>
                ) : null
              }
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Field
                    label="Tax year"
                    type="number"
                    min={2000}
                    max={2100}
                    required
                    aria-invalid={Boolean(yearError) || undefined}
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
                          syncTaxRules(nextYear);
                          if (nextYear < 2026) {
                            setSportsCreditUsd(0);
                            setSportsCreditZig(0);
                          }
                          if (nextYear <= 2026) {
                            setSportsCreditBroughtForwardUsd(0);
                            setSportsCreditBroughtForwardZig(0);
                            setSportsCreditBroughtForwardTaxYear(null);
                            setSportsCreditBroughtForwardReference("");
                          }
                        } catch {
                          // Validation error handled below.
                        }
                      }
                    }}
                  />
                  {yearError && <p className="mt-1 text-xs text-danger">{yearError}</p>}
                  {!yearError && yearValid && (taxYear > 2026 || taxYear < 2025) && (
                    <p className="mt-1 text-[11px] text-ink-faint">
                      {taxYear > 2026
                        ? `Using 2026.2 rules carried forward for ${taxYear} — update when official ${taxYear} rates or notices change.`
                        : `Using 2025.1 baseline rules carried forward for ${taxYear} — verify historical rates and dates.`}
                    </p>
                  )}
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
                  Shows both this quarter&apos;s incremental instalment share and the cumulative annual target. Confirmed prior-quarter payments are netted automatically.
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
                      {deletingDuplicate
                        ? "Updating\u2026"
                        : blockingDuplicate.payment_confirmed_at !== null ||
                            (blockingDuplicate.payments?.length ?? 0) > 0
                          ? "Void existing calculation"
                          : "Delete existing calculation"}
                    </button>
                  </div>
                </div>
              )}

              {business?.special_qpd_case === "notice58_unregistered_trade" && (
                <div className="rounded-md border border-seal/40 bg-seal-soft px-3 py-2.5 text-xs text-ink-soft">
                  This business uses a <span className="font-semibold text-ink">Public Notice 58 fixed quarterly USD obligation</span>{" "}
                  for unregistered traders. You can calculate QPD directly below — sales, deductions, and Section 13C credits do not alter the fixed quarterly charge.
                </div>
              )}

              {calcsError && <p className="text-xs text-danger">{calcsError}</p>}
            </SectionCard>

            {/* Prominent Exchange Rate Header Card */}
            {!isNotice58 && (
              <SectionCard
                id="exchange-rate"
                eyebrow="Exchange rate"
                description="Enter the official quarterly average rate applicable to this period. The calculation uses this rate for its currency rules; it does not substitute a live market quote."
                badge={
                  <span className="font-mono text-xs text-ink-soft">
                    {exchangeRate ? `1 USD = ${exchangeRate} ZiG` : "Rate required"}
                  </span>
                }
              >
                <div className="flex flex-wrap items-end gap-3">
                  <div className="min-w-[220px] flex-1">
                    <Field
                      label="Quarterly average auction / interbank rate (ZiG per USD)"
                      type="text"
                      inputMode="decimal"
                      required
                      aria-invalid={Boolean(rateError) || undefined}
                      hint="Converts ZiG sales & deductions when testing the 50:50 threshold and computing USD/ZiG equivalence."
                      value={exchangeRateInput}
                      placeholder="e.g. 26.80"
                      onChange={(e) => {
                        const raw = e.target.value;
                        setExchangeRateInput(raw);
                        setExchangeRateOrigin("user_entered");
                        if (!raw.trim()) {
                          setExchangeRate(null);
                          return;
                        }
                        const parsed = Number(raw);
                        setExchangeRate(Number.isFinite(parsed) && parsed > 0 ? parsed : null);
                      }}
                    />
                  </div>
                  {rbzHelperAvailable && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={handleFetchRbzRate}
                      disabled={fetchingRbzRate}
                      className="mb-5 shrink-0 text-xs"
                    >
                      {fetchingRbzRate ? "Fetching RBZ rate\u2026" : "Fetch RBZ interbank rate"}
                    </Button>
                  )}
                </div>
                <div className="mt-1">
                  <button
                    type="button"
                    aria-expanded={showRateProvenance}
                    onClick={() => setShowRateProvenance((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink-faint transition hover:text-ink-soft"
                  >
                    <span>{showRateProvenance ? "Hide source & date" : "Add source & date (optional)"}</span>
                    {!showRateProvenance && (exchangeRateSource.trim() || exchangeRateDate.trim() || exchangeRateOrigin === "retrieved") && (
                      <span className="font-mono text-[10px] text-ink-soft">
                        · {[exchangeRateSource.trim(), exchangeRateDate.trim(), exchangeRateOrigin === "retrieved" ? "Retrieved" : "User-entered"].filter(Boolean).join(" · ")}
                      </span>
                    )}
                  </button>
                  {showRateProvenance && (
                    <div className="mt-2.5 grid grid-cols-1 gap-3 rounded border border-line bg-paper/55 p-3 sm:grid-cols-12">
                      <div className="sm:col-span-6">
                        <Field
                          label="Rate source (optional)"
                          type="text"
                          maxLength={255}
                          placeholder="e.g. RBZ interbank rate, Q3 average"
                          value={exchangeRateSource}
                          onChange={(e) => setExchangeRateSource(e.target.value)}
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <Field
                          label="Rate date (optional)"
                          type="date"
                          value={exchangeRateDate}
                          onChange={(e) => setExchangeRateDate(e.target.value)}
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label htmlFor="exchange-rate-origin" className="mb-1.5 block text-xs font-medium text-ink-soft">
                          Entry origin
                        </label>
                        <select
                          id="exchange-rate-origin"
                          value={exchangeRateOrigin}
                          onChange={(e) =>
                            setExchangeRateOrigin(
                              e.target.value === "retrieved" ? "retrieved" : "user_entered"
                            )
                          }
                          className="h-10 w-full rounded border border-line bg-surface px-2.5 text-sm text-ink focus:border-seal focus:outline-none"
                        >
                          <option value="user_entered">User-entered</option>
                          <option value="retrieved">Retrieved</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>
                {rbzFetchNote && <p className="text-xs text-ink-soft">{rbzFetchNote}</p>}
                {rateError && <p className="text-xs text-danger">{rateError}</p>}
              </SectionCard>
            )}

            {isNotice58 && (
              <div id="optional-records" className="scroll-mt-28">
                <Card>
                  <button type="button" aria-expanded={showNotice58Optional} onClick={() => setShowNotice58Optional((v) => !v)} className="flex w-full items-center justify-between text-left text-xs font-medium text-ink-soft hover:text-ink">
                    <span>Optional sales, deductions &amp; exchange rate records (not used for Notice 58 tax)</span>
                    <span className="text-usd">{showNotice58Optional ? "Hide" : "Show"}</span>
                  </button>
                </Card>
                <div className="mt-4 lg:hidden">
                  <LiveQpdPreview compact preview={livePreview} usdSales={usdSales} zigSales={zigSales} totalDeductionsUsd={totalDeductionsUsd} totalDeductionsZig={totalDeductionsZig} exchangeRate={effectiveExchangeRate} taxYear={taxYear} quarter={quarter} />
                </div>
              </div>
            )}

            {(!isNotice58 || showNotice58Optional) && (
              <>
                {isNotice58 && (
                  <SectionCard eyebrow="Exchange rate (optional record)">
                    <Field
                      label="Quarterly average auction rate (ZiG per USD)"
                      type="text"
                      inputMode="decimal"
                      hint="Optional for Public Notice 58 fixed USD regimes; falls back to your business default if left blank."
                      value={exchangeRateInput}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setExchangeRateInput(raw);
                        if (!raw.trim()) {
                          setExchangeRate(null);
                          return;
                        }
                        const parsed = Number(raw);
                        setExchangeRate(Number.isFinite(parsed) && parsed > 0 ? parsed : null);
                      }}
                    />
                    {rateError && <p className="text-xs text-danger">{rateError}</p>}
                  </SectionCard>
                )}

                <SectionCard
                  id="income"
                  eyebrow="Income"
                  description="Enter sales in the currency in which they were earned. Use the monthly schedule or enter the annualised totals directly."
                >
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
                    <div>
                      <Field
                        label="USD sales (annualized)"
                        type="text"
                        inputMode="decimal"
                        aria-invalid={Boolean(usdSalesError) || undefined}
                        placeholder="0.00"
                        value={usdSalesDraft}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setUsdSalesDraft(raw);
                          const check = parseNumericDraft(raw);
                          if (check.valid) {
                            setUsdSalesError(null);
                            setUsdSales(check.value);
                          } else {
                            setUsdSalesError(check.message ?? "Invalid amount.");
                          }
                        }}
                      />
                      {usdSalesError && <p className="mt-1 text-xs text-danger">{usdSalesError}</p>}
                    </div>
                    <div>
                      <Field
                        label="ZiG sales (annualized)"
                        type="text"
                        inputMode="decimal"
                        aria-invalid={Boolean(zigSalesError) || undefined}
                        placeholder="0.00"
                        value={zigSalesDraft}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setZigSalesDraft(raw);
                          const check = parseNumericDraft(raw);
                          if (check.valid) {
                            setZigSalesError(null);
                            setZigSales(check.value);
                          } else {
                            setZigSalesError(check.message ?? "Invalid amount.");
                          }
                        }}
                      />
                      {zigSalesError && <p className="mt-1 text-xs text-danger">{zigSalesError}</p>}
                    </div>
                  </div>
                  <p className="text-xs text-ink-faint">
                    These two fields are what gets sent to the calculation - filled automatically from the
                    monthly breakdown above, or enter directly in manual mode.
                  </p>
                </SectionCard>
                {!isNotice58 && (
                  <div className="lg:hidden">
                    <LiveQpdPreview compact preview={livePreview} usdSales={usdSales} zigSales={zigSales} totalDeductionsUsd={totalDeductionsUsd} totalDeductionsZig={totalDeductionsZig} exchangeRate={effectiveExchangeRate} taxYear={taxYear} quarter={quarter} />
                  </div>
                )}
                <SectionCard
                  id="deductions"
                  eyebrow="Deductions &amp; Capital Allowances"
                  description="Record allowable business costs in their original currency. Use the asset register for qualifying capital allowances and retain supporting records."
                >
                  <div className="rounded-md border border-line bg-paper/30 px-3">
                    <CurrencyPairInput
                      label="Cost of sales"
                      usdValue={usdExpenses.cost_of_sales}
                      zigValue={zigExpenses.cost_of_sales}
                      onUsdChange={(v) => updateExpense("usd", "cost_of_sales", v)}
                      onZigChange={(v) => updateExpense("zig", "cost_of_sales", v)}
                      onValidityChange={(ok) => setPairValidity("cost_of_sales", ok)}
                    />
                    <CurrencyPairInput
                      label="Salaries"
                      usdValue={usdExpenses.salaries}
                      zigValue={zigExpenses.salaries}
                      onUsdChange={(v) => updateExpense("usd", "salaries", v)}
                      onZigChange={(v) => updateExpense("zig", "salaries", v)}
                      onValidityChange={(ok) => setPairValidity("salaries", ok)}
                    />
                    <CurrencyPairInput
                      label="Other expenses"
                      usdValue={usdExpenses.other_expenses}
                      zigValue={zigExpenses.other_expenses}
                      onUsdChange={(v) => updateExpense("usd", "other_expenses", v)}
                      onZigChange={(v) => updateExpense("zig", "other_expenses", v)}
                      onValidityChange={(ok) => setPairValidity("other_expenses", ok)}
                    />
                    <CurrencyPairInput
                      label="Capital allowances"
                      usdValue={usdExpenses.capital_allowances}
                      zigValue={zigExpenses.capital_allowances}
                      onUsdChange={(v) => updateExpense("usd", "capital_allowances", v)}
                      onZigChange={(v) => updateExpense("zig", "capital_allowances", v)}
                      onValidityChange={(ok) => setPairValidity("capital_allowances", ok)}
                    />
                    <p className="px-3 pb-2 text-xs text-ink-faint">
                      Apply SIA from the register below or enter non-SIA wear-and-tear supported by ZIMRA
                      or your tax practitioner.
                    </p>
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

                {/* Pre-Levy Tax Credits & Section 13C */}
                {!isNotice58 && (
                  <SectionCard
                    id="credits"
                    eyebrow="Pre-levy tax credits &amp; Section 13C"
                    badge={
                      taxYear >= 2026 ? (
                        <span className="rounded bg-zig-soft px-2 py-0.5 font-mono text-[10px] font-medium text-zig">
                          ITF 12C sequence (before 3% AIDS levy)
                        </span>
                      ) : null
                    }
                  >
                    <button
                      type="button"
                      onClick={() => setShowCreditsSection((v) => !v)}
                      className="flex w-full items-center justify-between text-left text-sm"
                    >
                      <span className="text-ink-faint">
                        Tax credits &amp; DTR &middot; Section 13C sports credit workflow
                      </span>
                      <span className="text-usd">{showCreditsSection ? "Hide" : "Configure"}</span>
                    </button>

                    {showCreditsSection && (
                      <div className="space-y-4 border-t border-line pt-4">
                        <div className="space-y-2">
                          <p className="text-xs font-semibold text-ink-soft">
                            Eligible tax credits &amp; double-taxation relief (pre-AIDS levy)
                          </p>
                          <div className="rounded-md border border-line bg-paper/30 px-3">
                            <CurrencyPairInput
                              label="Other tax credits & DTR"
                              hint="Applied against gross income tax before 3% AIDS levy."
                              usdValue={otherTaxCreditsUsd}
                              zigValue={otherTaxCreditsZig}
                              onUsdChange={setOtherTaxCreditsUsd}
                              onZigChange={setOtherTaxCreditsZig}
                              onValidityChange={(ok) => setPairValidity("other_tax_credits", ok)}
                            />
                          </div>
                          {(otherTaxCreditsUsd > 0 || otherTaxCreditsZig > 0) && (
                            <Field
                              label="Statutory / DTR credit reference"
                              required
                              value={otherTaxCreditReference}
                              onChange={(e) => setOtherTaxCreditReference(e.target.value)}
                              placeholder="Assessment notice, DTR schedule, or statutory reference"
                            />
                          )}
                        </div>

                        {taxYear >= 2026 && (
                          <div className="space-y-3 border-t border-line pt-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-ink">
                                Section 13C — Corporate Sports Development Credit
                              </span>
                              <span className="rounded bg-zig-soft px-2 py-0.5 font-mono text-[10px] font-medium text-zig">
                                Requires supporting evidence review
                              </span>
                            </div>

                            {section13cIneligibleReason && (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-paper px-3 py-2 text-xs text-ink-soft">
                                <span>{section13cIneligibleReason}</span>
                                {hasAnySection13cAmounts && (
                                  <button
                                    type="button"
                                    onClick={clearSection13cFields}
                                    className="shrink-0 font-semibold text-danger underline underline-offset-2"
                                  >
                                    Clear Section 13C values
                                  </button>
                                )}
                              </div>
                            )}

                            {(!section13cIneligibleReason || hasAnySection13cAmounts) && (
                              <>
                                <div className="rounded-md border border-line bg-paper/30 px-3">
                                  <CurrencyPairInput
                                    label="Current-year qualifying expenditure (US$10,000 combined cap)"
                                    usdValue={sportsCreditUsd}
                                    zigValue={sportsCreditZig}
                                    onUsdChange={setSportsCreditUsd}
                                    onZigChange={setSportsCreditZig}
                                    onValidityChange={(ok) => setPairValidity("sports_spend", ok)}
                                  />
                                </div>

                                {(sportsCreditUsd > 0 || sportsCreditZig > 0) && (
                                  <div className="space-y-3 rounded-md border border-line bg-paper/30 p-3">
                                    <label
                                      htmlFor="sports-activity-type"
                                      className="block text-xs font-medium text-ink-soft"
                                    >
                                      Qualifying activity
                                    </label>
                                    <select
                                      id="sports-activity-type"
                                      value={sportsActivityType}
                                      onChange={(e) =>
                                        setSportsActivityType(
                                          e.target.value as typeof sportsActivityType
                                        )
                                      }
                                      className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
                                    >
                                      <option value="">Select qualifying activity</option>
                                      <option value="rural_sports_academy">
                                        Establishment or maintenance of a rural sports academy
                                      </option>
                                      <option value="registered_youth_development_programme">
                                        Registered youth development programme (SRC registered)
                                      </option>
                                    </select>
                                    <Field
                                      label="Academy / programme name"
                                      required
                                      value={sportsProgrammeName}
                                      onChange={(e) => setSportsProgrammeName(e.target.value)}
                                    />
                                    {sportsActivityType === "rural_sports_academy" && (
                                      <>
                                        <Field
                                          label="Rural District Council area / location"
                                          required
                                          value={sportsRuralLocation}
                                          onChange={(e) => setSportsRuralLocation(e.target.value)}
                                        />
                                        <label className="flex items-start gap-2 text-xs text-ink-soft">
                                          <input
                                            type="checkbox"
                                            checked={sportsRuralAcademyQualificationConfirmed}
                                            onChange={(e) =>
                                              setSportsRuralAcademyQualificationConfirmed(
                                                e.target.checked
                                              )
                                            }
                                            className="mt-0.5"
                                          />
                                          <span>
                                            Confirm the academy is in a Rural District Council area
                                            and systematically trains, educates or develops athletes
                                            in one or more sports.
                                          </span>
                                        </label>
                                      </>
                                    )}
                                    {sportsActivityType === "registered_youth_development_programme" && (
                                      <Field
                                        label="Sports and Recreation Commission (SRC) registration reference"
                                        required
                                        value={sportsProgrammeRegistrationReference}
                                        onChange={(e) =>
                                          setSportsProgrammeRegistrationReference(e.target.value)
                                        }
                                      />
                                    )}
                                    <Field
                                      label="Date expenditure was incurred"
                                      type="date"
                                      required
                                      value={sportsExpenditureDate}
                                      onChange={(e) => setSportsExpenditureDate(e.target.value)}
                                    />
                                    <Field
                                      label="Supporting evidence reference"
                                      required
                                      value={sportsEvidenceReference}
                                      onChange={(e) => setSportsEvidenceReference(e.target.value)}
                                      placeholder="Invoice, payment proof, or ZIMRA working-paper ref"
                                    />
                                    {sportsCreditZig > 0 && (
                                      <Field
                                        label="Exchange-rate source for ZiG expenditure vs US$10,000 cap"
                                        required
                                        value={sportsExchangeRateSource}
                                        onChange={(e) => setSportsExchangeRateSource(e.target.value)}
                                        placeholder="e.g. RBZ interbank auction rate 26.80"
                                      />
                                    )}
                                  </div>
                                )}

                                {(sportsCreditUsd > 0 ||
                                  sportsCreditZig > 0 ||
                                  sportsCreditBroughtForwardUsd > 0 ||
                                  sportsCreditBroughtForwardZig > 0) && (
                                  <div className="space-y-2 rounded-md border border-line p-3">
                                    <label className="flex items-start gap-2 text-xs text-ink-soft">
                                      <input
                                        type="checkbox"
                                        checked={sportsCorporateTaxpayerConfirmed}
                                        onChange={(e) =>
                                          setSportsCorporateTaxpayerConfirmed(e.target.checked)
                                        }
                                        className="mt-0.5"
                                      />
                                      <span>
                                        Confirm this claimant is a qualifying corporate taxpayer
                                        paying corporate tax on trade or investment income.
                                      </span>
                                    </label>
                                    <label className="flex items-start gap-2 text-xs text-ink-soft">
                                      <input
                                        type="checkbox"
                                        checked={sportsPriorYearTaxCompliant}
                                        onChange={(e) =>
                                          setSportsPriorYearTaxCompliant(e.target.checked)
                                        }
                                        className="mt-0.5"
                                      />
                                      <span>
                                        Confirm prior-year ZIMRA tax compliance (registered &amp; up
                                        to date for the preceding year of assessment).
                                      </span>
                                    </label>
                                    <label className="flex items-start gap-2 text-xs text-ink-soft">
                                      <input
                                        type="checkbox"
                                        checked={sportsNssaCompliant}
                                        onChange={(e) => setSportsNssaCompliant(e.target.checked)}
                                        className="mt-0.5"
                                      />
                                      <span>
                                        Confirm compliance with applicable National Social Security
                                        Authority (NSSA) requirements.
                                      </span>
                                    </label>
                                  </div>
                                )}

                                {taxYear > 2026 && (
                                  <div className="space-y-3 border-t border-line pt-3">
                                    <p className="text-xs font-medium text-ink-soft">
                                      Section 13C opening balance brought forward from prior year
                                    </p>
                                    <div className="rounded-md border border-line bg-paper/30 px-3">
                                      <CurrencyPairInput
                                        label="Prior-year unused credit balance"
                                        usdValue={sportsCreditBroughtForwardUsd}
                                        zigValue={sportsCreditBroughtForwardZig}
                                        onUsdChange={(val) => {
                                          setSportsCreditBroughtForwardUsd(val);
                                          setSportsCreditBroughtForwardTaxYear((curr) =>
                                            resolveBroughtForwardTaxYear(
                                              taxYear,
                                              val,
                                              sportsCreditBroughtForwardZig,
                                              curr
                                            )
                                          );
                                        }}
                                        onZigChange={(val) => {
                                          setSportsCreditBroughtForwardZig(val);
                                          setSportsCreditBroughtForwardTaxYear((curr) =>
                                            resolveBroughtForwardTaxYear(
                                              taxYear,
                                              sportsCreditBroughtForwardUsd,
                                              val,
                                              curr
                                            )
                                          );
                                        }}
                                        onValidityChange={(ok) =>
                                          setPairValidity("sports_bf", ok)
                                        }
                                      />
                                    </div>
                                    {(sportsCreditBroughtForwardUsd > 0 ||
                                      sportsCreditBroughtForwardZig > 0) && (
                                      <>
                                        <Field
                                          label="Brought-forward tax year"
                                          type="number"
                                          required
                                          min={2026}
                                          max={taxYear - 1}
                                          value={sportsCreditBroughtForwardTaxYear ?? ""}
                                          onChange={(e) => {
                                            const trimmed = e.target.value.trim();
                                            if (!trimmed) {
                                              setSportsCreditBroughtForwardTaxYear(null);
                                              return;
                                            }
                                            const parsed = parseInt(trimmed, 10);
                                            setSportsCreditBroughtForwardTaxYear(
                                              Number.isInteger(parsed) ? parsed : null
                                            );
                                          }}
                                        />
                                        <Field
                                          label="Prior-year tax working-paper reference"
                                          required
                                          value={sportsCreditBroughtForwardReference}
                                          onChange={(e) =>
                                            setSportsCreditBroughtForwardReference(e.target.value)
                                          }
                                        />
                                      </>
                                    )}
                                  </div>
                                )}

                                {/* Live Section 13C Balance & Carry-Forward Tracker */}
                                {hasAnySection13cAmounts && (
                                  <div className="rounded-md border border-line bg-surface-2/60 p-3 text-xs">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="font-semibold text-ink">
                                        Section 13C Carry-Forward Ledger
                                      </span>
                                      <span className="font-mono text-[10px] text-zig">
                                        Requires supporting evidence review
                                      </span>
                                    </div>
                                    <div className="mt-2 grid grid-cols-2 gap-2 font-mono text-[11px] tabular-nums text-ink-soft sm:grid-cols-4">
                                      <div>
                                        <span className="block text-[10px] text-ink-faint">Opening b/f</span>
                                        <span>
                                          {money(sportsCreditBroughtForwardUsd, "USD")} /{" "}
                                          {money(sportsCreditBroughtForwardZig, "ZIG")}
                                        </span>
                                      </div>
                                      <div>
                                        <span className="block text-[10px] text-ink-faint">Eligible (cap US$10k)</span>
                                        <span>
                                          {money(previewSportsEligibleUsd, "USD")} /{" "}
                                          {money(previewSportsEligibleZig, "ZIG")}
                                        </span>
                                      </div>
                                      <div>
                                        <span className="block text-[10px] text-ink-faint">Applied</span>
                                        <span className="text-seal">
                                          {money(previewSportsAppliedUsd, "USD")} /{" "}
                                          {money(previewSportsAppliedZig, "ZIG")}
                                        </span>
                                      </div>
                                      <div>
                                        <span className="block text-[10px] text-ink-faint">
                                          {previewSportsLossUsd > 0 || previewSportsLossZig > 0
                                            ? "Added to loss"
                                            : "Closing c/f"}
                                        </span>
                                        <span>
                                          {previewSportsLossUsd > 0 || previewSportsLossZig > 0
                                            ? `${money(previewSportsLossUsd, "USD")} / ${money(previewSportsLossZig, "ZIG")}`
                                            : `${money(previewSportsCarryUsd, "USD")} / ${money(previewSportsCarryZig, "ZIG")}`}
                                        </span>
                                      </div>
                                    </div>
                                  </div>
                                )}

                                <p className="text-xs leading-relaxed text-ink-faint">
                                  Qualifying corporate sports expenditure is capped at US$10,000 (or ZiG equivalent). Declarations above guide record preparation — ZIMRA acceptance requires supporting evidence satisfactory to the Commissioner.
                                </p>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </SectionCard>
                )}

                {/* Post-Levy Withholding Tax Prepayments */}
                {!isNotice58 && (
                  <SectionCard
                    id="withholding"
                    eyebrow="Withholding tax prepayments"
                    badge={
                      <span className="font-mono text-[10px] text-ink-faint">
                        Deducted after AIDS levy &amp; QPD target
                      </span>
                    }
                  >
                    <button
                      type="button"
                      onClick={() => setShowWhtSection((v) => !v)}
                      className="flex w-full items-center justify-between text-left text-sm"
                    >
                      <span className="text-ink-faint">
                        Section 80 contract WHT &middot; Directors&apos; fees WHT &middot; Other WHT
                      </span>
                      <span className="text-usd">{showWhtSection ? "Hide" : "Edit"}</span>
                    </button>
                    {showWhtSection && (
                      <div className="space-y-3 border-t border-line pt-4">
                        <div className="rounded-md border border-line bg-paper/30 px-3">
                          <CurrencyPairInput
                            label="Contract withholding tax (Section 80)"
                            usdValue={withholdingSection80Usd}
                            zigValue={withholdingSection80Zig}
                            onUsdChange={setWithholdingSection80Usd}
                            onZigChange={setWithholdingSection80Zig}
                            onValidityChange={(ok) => setPairValidity("wht_s80", ok)}
                          />
                          <CurrencyPairInput
                            label="Withholding tax on directors' fees"
                            usdValue={withholdingDirectorsFeesUsd}
                            zigValue={withholdingDirectorsFeesZig}
                            onUsdChange={setWithholdingDirectorsFeesUsd}
                            onZigChange={setWithholdingDirectorsFeesZig}
                            onValidityChange={(ok) => setPairValidity("wht_dir", ok)}
                          />
                          <CurrencyPairInput
                            label="Other non-final withholding tax paid"
                            usdValue={withholdingOtherUsd}
                            zigValue={withholdingOtherZig}
                            onUsdChange={setWithholdingOtherUsd}
                            onZigChange={setWithholdingOtherZig}
                            onValidityChange={(ok) => setPairValidity("wht_other", ok)}
                          />
                        </div>
                        <p className="text-xs text-ink-faint">
                          Enter only non-final creditable withholding tax supported by an official withholding-tax certificate. Exclude final WHT.
                        </p>
                        {(withholdingCreditsUsd > 0 || withholdingCreditsZig > 0) && (
                          <Field
                            label="Withholding certificate / official statement reference"
                            required
                            value={withholdingCreditReference}
                            onChange={(e) => setWithholdingCreditReference(e.target.value)}
                            placeholder="Enter the WHT certificate or statement reference"
                          />
                        )}
                      </div>
                    )}
                  </SectionCard>
                )}

                <SectionCard id="adjustments" eyebrow="Assessed losses &amp; tax adjustments">
                  <button
                    type="button"
                    onClick={() => setShowAdjustments((v) => !v)}
                    className="flex w-full items-center justify-between text-left text-sm"
                  >
                    <span className="text-ink-faint">
                      Assessed loss b/f &middot; TaRMS add-backs &amp; allowable reliefs
                    </span>
                    <span className="text-usd">{showAdjustments ? "Hide" : "Edit"}</span>
                  </button>
                  {showAdjustments && (
                    <div className="space-y-3 border-t border-line pt-4">
                      <p className="text-xs text-ink-faint">
                        Optional. Assessed loss b/f reduces taxable income before tax and AIDS levy.
                      </p>
                      <div className="rounded-md border border-line bg-paper/30 px-3">
                        <CurrencyPairInput
                          label="Assessed loss b/f"
                          usdValue={assessedLossUsd}
                          zigValue={assessedLossZig}
                          onUsdChange={setAssessedLossUsd}
                          onZigChange={setAssessedLossZig}
                          onValidityChange={(ok) => setPairValidity("assessed_loss", ok)}
                        />
                      </div>

                      <div className="border-t border-line pt-3">
                        <button
                          type="button"
                          onClick={() => setShowTaxComputeAdj((v) => !v)}
                          className="flex w-full items-center justify-between text-left text-xs font-medium text-ink-soft hover:text-ink"
                        >
                          <span>Tax computation adjustments (add-backs, exempt income &amp; reliefs)</span>
                          <span className="text-usd">{showTaxComputeAdj ? "Hide" : "Show"}</span>
                        </button>
                        {showTaxComputeAdj && (
                          <div className="mt-3 space-y-1 rounded-md border border-line bg-paper/30 px-3 py-2">
                            <p className="pb-2 text-xs text-ink-faint">
                              Non-deductible add-backs are added back from &ldquo;Other expenses&rdquo;, so their sum must be &le; Other expenses in that currency.
                            </p>
                            <CurrencyPairInput
                              label="Non-deductible depreciation"
                              usdValue={usdAdjustments.depreciation}
                              zigValue={zigAdjustments.depreciation}
                              onUsdChange={(v) => updateAdjustment("usd", "depreciation", v)}
                              onZigChange={(v) => updateAdjustment("zig", "depreciation", v)}
                              onValidityChange={(ok) => setPairValidity("adj_dep", ok)}
                            />
                            <CurrencyPairInput
                              label="Unapproved donations"
                              usdValue={usdAdjustments.unapproved_donations}
                              zigValue={zigAdjustments.unapproved_donations}
                              onUsdChange={(v) => updateAdjustment("usd", "unapproved_donations", v)}
                              onZigChange={(v) => updateAdjustment("zig", "unapproved_donations", v)}
                              onValidityChange={(ok) => setPairValidity("adj_don", ok)}
                            />
                            <CurrencyPairInput
                              label="Entertainment expenses"
                              usdValue={usdAdjustments.entertainment}
                              zigValue={zigAdjustments.entertainment}
                              onUsdChange={(v) => updateAdjustment("usd", "entertainment", v)}
                              onZigChange={(v) => updateAdjustment("zig", "entertainment", v)}
                              onValidityChange={(ok) => setPairValidity("adj_ent", ok)}
                            />
                            <CurrencyPairInput
                              label="Fines & penalties"
                              usdValue={usdAdjustments.fines_penalties}
                              zigValue={zigAdjustments.fines_penalties}
                              onUsdChange={(v) => updateAdjustment("usd", "fines_penalties", v)}
                              onZigChange={(v) => updateAdjustment("zig", "fines_penalties", v)}
                              onValidityChange={(ok) => setPairValidity("adj_fines", ok)}
                            />
                            <CurrencyPairInput
                              label="Taxable asset recoupments"
                              usdValue={usdAdjustments.recoupments}
                              zigValue={zigAdjustments.recoupments}
                              onUsdChange={(v) => updateAdjustment("usd", "recoupments", v)}
                              onZigChange={(v) => updateAdjustment("zig", "recoupments", v)}
                              onValidityChange={(ok) => setPairValidity("adj_recoup", ok)}
                            />
                            <CurrencyPairInput
                              label="Exempt / non-taxable income"
                              usdValue={usdAdjustments.exempt_income}
                              zigValue={zigAdjustments.exempt_income}
                              onUsdChange={(v) => updateAdjustment("usd", "exempt_income", v)}
                              onZigChange={(v) => updateAdjustment("zig", "exempt_income", v)}
                              onValidityChange={(ok) => setPairValidity("adj_exempt", ok)}
                            />
                            <CurrencyPairInput
                              label="Allowable finance costs"
                              usdValue={usdAdjustments.finance_costs}
                              zigValue={zigAdjustments.finance_costs}
                              onUsdChange={(v) => updateAdjustment("usd", "finance_costs", v)}
                              onZigChange={(v) => updateAdjustment("zig", "finance_costs", v)}
                              onValidityChange={(ok) => setPairValidity("adj_fin", ok)}
                            />
                            <CurrencyPairInput
                              label="Scrapping allowance"
                              usdValue={usdAdjustments.scrapping_allowance}
                              zigValue={zigAdjustments.scrapping_allowance}
                              onUsdChange={(v) => updateAdjustment("usd", "scrapping_allowance", v)}
                              onZigChange={(v) => updateAdjustment("zig", "scrapping_allowance", v)}
                              onValidityChange={(ok) => setPairValidity("adj_scrap", ok)}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                  {adjustmentError && <p className="text-xs text-danger">{adjustmentError}</p>}
                </SectionCard>
              </>
            )}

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

            <div className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-end gap-3 border-t border-line bg-paper/95 px-4 py-3 backdrop-blur lg:static lg:z-auto lg:border-0 lg:bg-transparent lg:px-0 lg:py-0 lg:backdrop-blur-0">
              <Button type="submit" variant="primary" disabled={calculating} className="w-full sm:w-auto">
                {calculating
                  ? "Saving\u2026"
                  : revisingCalc
                  ? "Save revised QPD"
                  : "Calculate QPD"}
              </Button>
            </div>
          </form>

          <aside className="hidden lg:sticky lg:top-28 lg:block">
            <LiveQpdPreview
              preview={livePreview}
              usdSales={usdSales}
              zigSales={zigSales}
              totalDeductionsUsd={totalDeductionsUsd}
              totalDeductionsZig={totalDeductionsZig}
              exchangeRate={effectiveExchangeRate}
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