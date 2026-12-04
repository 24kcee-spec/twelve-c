import { getBusinessViewHref } from "./navigation";
import { evaluatedQuarterObligations, splitObligations, startOfDay } from "./qpdStatus";
import { roundHalfUpCents } from "./zimraMath";
import { Business, QpdCalculationOut } from "./types";

export type PortfolioFilter = "all" | "attention" | "overdue" | "clear";

export interface BusinessPortfolioMetrics {
  overdueCount: number;
  overdueUsd: number;
  overdueZig: number;
  upcomingCount: number;
  upcomingUsd: number;
  upcomingZig: number;
  unconfirmedCount: number;
  hasCalculations: boolean;
  notice58Only: boolean;
  status: "overdue" | "attention" | "clear" | "empty";
}

export interface PortfolioItemInput {
  business: Business;
  calculations: QpdCalculationOut[];
}

export interface PortfolioSummary {
  totalBusinesses: number;
  overdueBusinesses: number;
  overdueInstalments: number;
  overdueUsd: number;
  overdueZig: number;
  upcomingUsd: number;
  upcomingZig: number;
  unconfirmedCalculations: number;
  upToDateBusinesses: number;
}

export function extractTaxYears(calculations: Pick<QpdCalculationOut, "tax_year">[]): number[] {
  const years = new Set<number>();
  for (const c of calculations) {
    years.add(c.tax_year);
  }
  return Array.from(years).sort((a, b) => b - a);
}

export function getBusinessPortfolioMetrics(
  calculations: QpdCalculationOut[],
  today: Date = startOfDay(new Date())
): BusinessPortfolioMetrics {
  if (calculations.length === 0) {
    return {
      overdueCount: 0,
      overdueUsd: 0,
      overdueZig: 0,
      upcomingCount: 0,
      upcomingUsd: 0,
      upcomingZig: 0,
      unconfirmedCount: 0,
      hasCalculations: false,
      notice58Only: false,
      status: "empty",
    };
  }

  const years = extractTaxYears(calculations);
  let overdueCount = 0;
  let overdueUsd = 0;
  let overdueZig = 0;
  let upcomingCount = 0;
  let upcomingUsd = 0;
  let upcomingZig = 0;
  let unconfirmedCount = 0;

  for (const year of years) {
    const obligations = evaluatedQuarterObligations(calculations, year);
    const { overdue, upcoming } = splitObligations(obligations, today);
    for (const o of overdue) {
      overdueCount += 1;
      overdueUsd += o.usdBalance;
      overdueZig += o.zigBalance;
    }
    for (const o of upcoming) {
      upcomingCount += 1;
      upcomingUsd += o.usdBalance;
      upcomingZig += o.zigBalance;
    }
    for (const o of obligations) {
      if (!o.paid && !o.confirmed) {
        unconfirmedCount += 1;
      }
    }
  }

  let status: BusinessPortfolioMetrics["status"] = "clear";
  if (overdueCount > 0) status = "overdue";
  else if (unconfirmedCount > 0 || upcomingCount > 0) status = "attention";

  const notice58Only =
    calculations.length > 0 &&
    calculations.every((c) => c.result_json.rule_mode === "notice58_fixed_quarterly");

  return {
    overdueCount,
    overdueUsd: roundHalfUpCents(overdueUsd),
    overdueZig: roundHalfUpCents(overdueZig),
    upcomingCount,
    upcomingUsd: roundHalfUpCents(upcomingUsd),
    upcomingZig: roundHalfUpCents(upcomingZig),
    unconfirmedCount,
    hasCalculations: true,
    notice58Only,
    status,
  };
}

export function computePortfolioSummary(
  items: PortfolioItemInput[],
  today: Date = startOfDay(new Date())
): PortfolioSummary {
  let overdueBusinesses = 0;
  let overdueInstalments = 0;
  let overdueUsd = 0;
  let overdueZig = 0;
  let upcomingUsd = 0;
  let upcomingZig = 0;
  let unconfirmedCalculations = 0;
  let upToDateBusinesses = 0;

  for (const item of items) {
    const m = getBusinessPortfolioMetrics(item.calculations, today);
    if (m.overdueCount > 0) overdueBusinesses += 1;
    overdueInstalments += m.overdueCount;
    overdueUsd += m.overdueUsd;
    overdueZig += m.overdueZig;
    upcomingUsd += m.upcomingUsd;
    upcomingZig += m.upcomingZig;
    unconfirmedCalculations += m.unconfirmedCount;
    if (m.status === "clear") upToDateBusinesses += 1;
  }

  return {
    totalBusinesses: items.length,
    overdueBusinesses,
    overdueInstalments,
    overdueUsd: roundHalfUpCents(overdueUsd),
    overdueZig: roundHalfUpCents(overdueZig),
    upcomingUsd: roundHalfUpCents(upcomingUsd),
    upcomingZig: roundHalfUpCents(upcomingZig),
    unconfirmedCalculations,
    upToDateBusinesses,
  };
}

export function filterPortfolioBusinesses<T extends PortfolioItemInput>(
  items: T[],
  { query, filter }: { query: string; filter: PortfolioFilter },
  today: Date = startOfDay(new Date())
): T[] {
  const normalizedQuery = query.trim().toLowerCase();

  return items.filter((item) => {
    if (normalizedQuery && !item.business.name.toLowerCase().includes(normalizedQuery)) {
      return false;
    }
    if (filter === "all") return true;
    const metrics = getBusinessPortfolioMetrics(item.calculations, today);
    if (filter === "overdue") return metrics.overdueCount > 0;
    if (filter === "attention") {
      return metrics.overdueCount > 0 || metrics.unconfirmedCount > 0 || metrics.upcomingCount > 0;
    }
    if (filter === "clear") return metrics.status === "clear";
    return true;
  });
}

export type CommandGroup =
  | "Current business"
  | "Businesses"
  | "Navigation"
  | "Reference"
  | "Preferences";

export interface CommandAction {
  id: string;
  group: CommandGroup;
  title: string;
  subtitle?: string;
  href?: string;
  theme?: "light" | "dark" | "system";
  shortcut?: string;
  keywords: string;
}

export function buildCommandActions({
  businesses,
  currentBusiness,
  isStudyGuest,
}: {
  businesses: Business[] | null | undefined;
  currentBusiness: Business | null;
  isStudyGuest: boolean;
}): CommandAction[] {
  const actions: CommandAction[] = [];

  if (currentBusiness) {
    actions.push(
      {
        id: `current-new-${currentBusiness.id}`,
        group: "Current business",
        title: `New QPD calculation — ${currentBusiness.name}`,
        subtitle: "Enter sales, deductions, and preview QPD due",
        href: `/dashboard/${currentBusiness.id}/new`,
        shortcut: "N",
        keywords: `new calculate qpd ${currentBusiness.name}`,
      },
      {
        id: `current-overview-${currentBusiness.id}`,
        group: "Current business",
        title: `Overview — ${currentBusiness.name}`,
        subtitle: "Quarter strip, results, and payment confirmation",
        href: getBusinessViewHref(currentBusiness.id, "overview"),
        keywords: `overview summary payments ${currentBusiness.name}`,
      },
      {
        id: `current-reconciliation-${currentBusiness.id}`,
        group: "Current business",
        title: `Reconciliation — ${currentBusiness.name}`,
        subtitle: "QPD payments confirmed versus amounts due",
        href: getBusinessViewHref(currentBusiness.id, "reconciliation"),
        keywords: `reconciliation qpd compliance audit ${currentBusiness.name}`,
      },
      {
        id: `current-history-${currentBusiness.id}`,
        group: "Current business",
        title: `History — ${currentBusiness.name}`,
        subtitle: "All saved calculations by tax year",
        href: getBusinessViewHref(currentBusiness.id, "history"),
        keywords: `history log previous calculations ${currentBusiness.name}`,
      }
    );
  }

  for (const b of businesses ?? []) {
    actions.push(
      {
        id: `biz-open-${b.id}`,
        group: "Businesses",
        title: b.name,
        subtitle: `ZiG ${b.default_exchange_rate}/USD · ${(b.default_tax_rate * 100).toFixed(0)}% tax`,
        href: `/dashboard/${b.id}`,
        keywords: `business switch open ${b.name}`,
      },
      {
        id: `biz-new-${b.id}`,
        group: "Businesses",
        title: `${b.name} — New QPD calculation`,
        subtitle: "Start a new QPD filing for this business",
        href: `/dashboard/${b.id}/new`,
        keywords: `business new qpd calculate ${b.name}`,
      },
      {
        id: `biz-recon-${b.id}`,
        group: "Businesses",
        title: `${b.name} — Reconciliation`,
        subtitle: "Review annual compliance & exports",
        href: getBusinessViewHref(b.id, "reconciliation"),
        keywords: `business reconciliation export pdf excel ${b.name}`,
      }
    );
  }

  actions.push(
    {
      id: "nav-dashboard",
      group: "Navigation",
      title: "All businesses (Dashboard)",
      subtitle: "Portfolio overview, filters, and due alerts",
      href: "/dashboard",
      shortcut: "G D",
      keywords: "dashboard home portfolio businesses",
    },
    {
      id: "nav-integrations",
      group: "Navigation",
      title: "Plugins & Integrations",
      subtitle: "Link Vercel, Render, Neon & TinyFish",
      href: "/integrations",
      shortcut: "G P",
      keywords: "plugins integrations vercel render neon tinyfish deploy database",
    }
  );

  if (!isStudyGuest) {
    actions.push({
      id: "nav-account",
      group: "Navigation",
      title: "Account & security",
      subtitle: "Two-factor authentication and credentials",
      href: "/account",
      shortcut: "G A",
      keywords: "account security mfa password profile",
    });
  }

  actions.push(
    {
      id: "ref-tutorial",
      group: "Reference",
      title: "How Twelve C works",
      subtitle: "Cumulative QPD method, dates & worked example",
      href: "/tutorial",
      shortcut: "G H",
      keywords: "tutorial help guide example dates",
    },
    {
      id: "ref-learn",
      group: "Reference",
      title: "Know your taxes (Tax guide)",
      subtitle: "ZIMRA business types, VAT & QPD rules",
      href: "/learn",
      shortcut: "G L",
      keywords: "learn tax guide zimra rules public notice 17 notice 36 notice 58 2026",
    },
    {
      id: "theme-light",
      group: "Preferences",
      title: "Switch appearance to Light",
      subtitle: "Warm parchment ledger theme",
      theme: "light",
      keywords: "theme light appearance mode",
    },
    {
      id: "theme-dark",
      group: "Preferences",
      title: "Switch appearance to Dark",
      subtitle: "Night Ledger dark theme",
      theme: "dark",
      keywords: "theme dark appearance mode",
    },
    {
      id: "theme-system",
      group: "Preferences",
      title: "Switch appearance to Auto (System)",
      subtitle: "Match operating system preference",
      theme: "system",
      keywords: "theme system auto appearance mode",
    }
  );

  return actions;
}

export function filterCommandActions(actions: CommandAction[], query: string): CommandAction[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    // Keep initial command list focused: Current business + primary Businesses + Navigation + Reference
    return actions.filter((a) => !a.id.startsWith("biz-new-") && !a.id.startsWith("biz-recon-"));
  }

  const scored: { action: CommandAction; score: number }[] = [];
  for (const action of actions) {
    const titleLower = action.title.toLowerCase();
    const subLower = (action.subtitle ?? "").toLowerCase();
    const kwLower = action.keywords.toLowerCase();

    if (titleLower.startsWith(q)) {
      scored.push({ action, score: 4 });
    } else if (titleLower.includes(q)) {
      scored.push({ action, score: 3 });
    } else if (subLower.includes(q)) {
      scored.push({ action, score: 2 });
    } else if (kwLower.includes(q)) {
      scored.push({ action, score: 1 });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.action);
}
