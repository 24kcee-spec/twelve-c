import { SpecialQpdCase, TaxpayerCategory } from "./types";
import { defaultTaxYear, getNotice58FixedQpdAmount, resolveTaxpayerTaxRate } from "./zimraMath";

export const TAXPAYER_CATEGORY_OPTIONS: { value: TaxpayerCategory; label: string }[] = [
  { value: "company_or_trust", label: "Company or trust — 25%" },
  { value: "individual_trade", label: "Individual trade — 25%" },
  { value: "pension_fund", label: "Pension fund — 15%" },
  {
    value: "licensed_investor",
    label: "Licensed investor — 0% first five years, then 25%",
  },
  { value: "special_mining_lease", label: "Holder of a special mining lease — 15%" },
  {
    value: "mining_company_or_trust",
    label: "Company or trust with mining income — 25%",
  },
  {
    value: "boot_bot_operator",
    label: "Approved BOOT/BOT arrangement — 0% then 15% then reviewed rate",
  },
  {
    value: "industrial_park_developer",
    label: "Industrial park developer — 0% first five years, then 25%",
  },
  {
    value: "tourist_development_zone_operator",
    label: "Approved tourist development zone operator — 0% first five years, then 25%",
  },
  {
    value: "manufacturing_exporter",
    label: "Manufacturing exporter — export-linked rate",
  },
  {
    value: "special_economic_zone_operator",
    label: "Special economic zone operator — 0% first five years, then 15%",
  },
];

export const SPECIAL_QPD_CASE_OPTIONS: { value: SpecialQpdCase; label: string }[] = [
  { value: "standard", label: "Standard self-assessment QPD" },
  {
    value: "migrated_transport_operator",
    label: "Migrated transport operator — self-assessment",
  },
  { value: "migrated_professional", label: "Migrated professional — self-assessment" },
  {
    value: "notice58_unregistered_trade",
    label: "Public Notice 58 — unregistered trader fixed quarterly amount",
  },
];

export const NOTICE58_TRADE_OPTIONS: { value: string; label: string }[] = [
  { value: "spare_parts_dealer", label: "Spare parts dealer — US$9,000 per QPD" },
  { value: "car_dealer", label: "Car dealer — US$15,000 per QPD" },
  {
    value: "groceries_kitchenware_merchandiser",
    label: "Groceries / kitchenware merchandiser — US$9,000 per QPD",
  },
  { value: "fabric_merchandiser", label: "Fabric merchandiser — US$12,000 per QPD" },
  {
    value: "clothing_merchandiser_or_boutique",
    label: "Clothing merchandiser / boutique — US$12,000 per QPD",
  },
  { value: "hardware_operator", label: "Hardware operator — US$15,000 per QPD" },
  { value: "tourism_lodge", label: "Lodge — US$5,000 per QPD" },
];

export const TAXPAYER_CATEGORY_SHORT_LABELS: Record<TaxpayerCategory, string> = {
  company_or_trust: "Company / trust",
  individual_trade: "Individual trade",
  pension_fund: "Pension fund",
  licensed_investor: "Licensed investor",
  special_mining_lease: "Special mining lease",
  mining_company_or_trust: "Mining company / trust",
  boot_bot_operator: "BOOT / BOT operator",
  industrial_park_developer: "Industrial park developer",
  tourist_development_zone_operator: "TDZ operator",
  manufacturing_exporter: "Manufacturing exporter",
  special_economic_zone_operator: "SEZ operator",
};

export const SPECIAL_CASE_SHORT_LABELS: Partial<Record<SpecialQpdCase, string>> = {
  migrated_transport_operator: "Migrated transport operator",
  migrated_professional: "Migrated professional",
  notice58_unregistered_trade: "Public Notice 58 fixed QPD",
};

export const REQUIRES_YEARS_CATEGORIES: TaxpayerCategory[] = [
  "licensed_investor",
  "boot_bot_operator",
  "industrial_park_developer",
  "tourist_development_zone_operator",
  "special_economic_zone_operator",
];

export function requiresYearsInOperation(category: TaxpayerCategory): boolean {
  return REQUIRES_YEARS_CATEGORIES.includes(category);
}

export interface BusinessProfileDraft {
  name: string;
  defaultExchangeRate: string;
  taxpayerCategory: TaxpayerCategory;
  specialQpdCase: SpecialQpdCase;
  registeredWithZimra: boolean;
  notice58TradeType: string;
  yearsInOperation: string;
  manufacturingExportPercent: string;
}

export interface ValidatedBusinessProfilePayload {
  name: string;
  default_exchange_rate: number;
  taxpayer_category: TaxpayerCategory;
  special_qpd_case: SpecialQpdCase;
  registered_with_zimra: boolean;
  notice58_trade_type: string | null;
  years_in_operation: number | null;
  manufacturing_export_percent: number | null;
}

export function describeBusinessProfileSummary(
  draft: Omit<BusinessProfileDraft, "name" | "defaultExchangeRate">
): string | null {
  const needsYears = requiresYearsInOperation(draft.taxpayerCategory);
  const years = draft.yearsInOperation.trim() ? Number(draft.yearsInOperation) : null;
  const exportPct = draft.manufacturingExportPercent.trim()
    ? Number(draft.manufacturingExportPercent)
    : null;
  try {
    const activeTaxYear = defaultTaxYear();
    if (draft.specialQpdCase === "notice58_unregistered_trade") {
      const fixed = getNotice58FixedQpdAmount(
        activeTaxYear,
        draft.specialQpdCase,
        false,
        draft.notice58TradeType
      );
      return fixed !== null
        ? `Fixed QPD amount: US$${fixed.toLocaleString("en-US")} per quarter (${activeTaxYear} Public Notice 58)`
        : "Select a Public Notice 58 trader category";
    }
    const rate = resolveTaxpayerTaxRate(
      activeTaxYear,
      draft.taxpayerCategory,
      needsYears ? years : null,
      draft.taxpayerCategory === "manufacturing_exporter" ? exportPct : null,
      draft.specialQpdCase,
      draft.registeredWithZimra,
      null
    );
    return `Effective income tax rate: ${Number((rate * 100).toFixed(2))}% (+ 3% AIDS levy)`;
  } catch (err) {
    return err instanceof Error ? err.message : null;
  }
}

export function validateBusinessProfileDraft(
  draft: BusinessProfileDraft
): { ok: true; payload: ValidatedBusinessProfilePayload } | { ok: false; error: string } {
  const trimmedName = draft.name.trim();
  if (!trimmedName) {
    return { ok: false, error: "Business name is required." };
  }

  const parsedRate = Number(draft.defaultExchangeRate);
  if (!draft.defaultExchangeRate.trim() || !Number.isFinite(parsedRate) || !(parsedRate > 0)) {
    return { ok: false, error: "Enter a valid default exchange rate greater than zero." };
  }

  const needsYears = requiresYearsInOperation(draft.taxpayerCategory);
  const years = draft.yearsInOperation.trim() ? Number(draft.yearsInOperation) : null;
  const exportPercent = draft.manufacturingExportPercent.trim()
    ? Number(draft.manufacturingExportPercent)
    : null;

  if (
    needsYears &&
    (!Number.isInteger(years) || years === null || years < 1 || years > 100)
  ) {
    return {
      ok: false,
      error: "Enter the number of completed years in operation for this taxpayer category.",
    };
  }
  if (
    draft.taxpayerCategory === "manufacturing_exporter" &&
    (exportPercent === null ||
      !Number.isFinite(exportPercent) ||
      exportPercent < 0 ||
      exportPercent > 100)
  ) {
    return {
      ok: false,
      error: "Enter the percentage of the manufacturer's output exported (0–100).",
    };
  }
  if (draft.specialQpdCase === "notice58_unregistered_trade" && !draft.notice58TradeType) {
    return { ok: false, error: "Select the matching Public Notice 58 trader category." };
  }

  return {
    ok: true,
    payload: {
      name: trimmedName,
      default_exchange_rate: parsedRate,
      taxpayer_category: draft.taxpayerCategory,
      special_qpd_case: draft.specialQpdCase,
      registered_with_zimra:
        draft.specialQpdCase === "notice58_unregistered_trade" ? false : draft.registeredWithZimra,
      notice58_trade_type:
        draft.specialQpdCase === "notice58_unregistered_trade" ? draft.notice58TradeType : null,
      years_in_operation: needsYears ? years : null,
      manufacturing_export_percent:
        draft.taxpayerCategory === "manufacturing_exporter" ? exportPercent : null,
    },
  };
}

export function getTaxpayerClassificationWarning(input: {
  taxpayerCategory: TaxpayerCategory;
  specialQpdCase: SpecialQpdCase;
  registeredWithZimra: boolean;
  yearsInOperation?: number | null;
  manufacturingExportPercent?: number | null;
}): { level: "warning" | "info"; message: string } | null {
  if (input.specialQpdCase === "notice58_unregistered_trade") {
    return {
      level: "warning",
      message:
        "Public Notice 58 fixed quarterly USD amounts apply only while unregistered. If you register or apply for registration by the QPD due date, switch to normal self-assessment.",
    };
  }
  if (!input.registeredWithZimra) {
    return {
      level: "warning",
      message:
        "Unregistered profile requires confirmation: migrated self-assessment applies only to eligible 2026 migrated transport/professional operators, otherwise ZIMRA registration or tax advice is required.",
    };
  }
  const years = input.yearsInOperation ?? null;
  if (
    input.taxpayerCategory === "boot_bot_operator" &&
    years !== null &&
    years > 10
  ) {
    return {
      level: "warning",
      message:
        "BOOT/BOT rate beyond year 10 is not auto-configured. Confirm the approved statutory rate with a tax adviser before filing.",
    };
  }
  if (
    ["licensed_investor", "boot_bot_operator", "industrial_park_developer", "tourist_development_zone_operator", "special_economic_zone_operator"].includes(
      input.taxpayerCategory
    ) &&
    years !== null &&
    years <= 5
  ) {
    return {
      level: "warning",
      message:
        "0% tax holiday applied for the first 5 years. Confirm active ZIMRA/ZIDA approval certificates and note that Section 13C/credits are not consumed while tax is zero.",
    };
  }
  if (
    ["special_mining_lease", "mining_company_or_trust", "pension_fund", "special_economic_zone_operator", "manufacturing_exporter"].includes(
      input.taxpayerCategory
    )
  ) {
    return {
      level: "info",
      message:
        "Special taxpayer class selected — verify supporting status documentation (export percentage certificates, mining lease/SEZ licence, or pension registration) before filing.",
    };
  }
  return null;
}

