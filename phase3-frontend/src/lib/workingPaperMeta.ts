export interface WorkingPaperMeta {
  firmName: string;
  tinNumber: string;
  clientRef: string;
  preparedBy: string;
  reviewedBy: string;
}

const MAX_FIELD_LEN = 120;
const STORAGE_PREFIX = "twelveC:wpMeta:";

const FIELD_QUERY_KEYS: readonly [keyof WorkingPaperMeta, string][] = [
  ["firmName", "firm_name"],
  ["tinNumber", "tin_number"],
  ["clientRef", "client_ref"],
  ["preparedBy", "prepared_by"],
  ["reviewedBy", "reviewed_by"],
];

export function emptyWorkingPaperMeta(): WorkingPaperMeta {
  return {
    firmName: "",
    tinNumber: "",
    clientRef: "",
    preparedBy: "",
    reviewedBy: "",
  };
}

/** Strips control characters, trims whitespace, and clamps length for safe headers/exports. */
export function sanitizeMetaValue(raw: unknown, maxLen = MAX_FIELD_LEN): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001F\u007F\uFFFE\uFFFF]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function normalizeWorkingPaperMeta(
  raw?: Partial<WorkingPaperMeta> | null
): WorkingPaperMeta {
  return {
    firmName: sanitizeMetaValue(raw?.firmName),
    tinNumber: sanitizeMetaValue(raw?.tinNumber, 60),
    clientRef: sanitizeMetaValue(raw?.clientRef, 60),
    preparedBy: sanitizeMetaValue(raw?.preparedBy),
    reviewedBy: sanitizeMetaValue(raw?.reviewedBy),
  };
}

export function hasWorkingPaperMeta(meta?: Partial<WorkingPaperMeta> | null): boolean {
  if (!meta) return false;
  const n = normalizeWorkingPaperMeta(meta);
  return Boolean(n.firmName || n.tinNumber || n.clientRef || n.preparedBy || n.reviewedBy);
}

export function loadWorkingPaperMeta(businessId: string): WorkingPaperMeta {
  if (typeof window === "undefined" || !businessId) return emptyWorkingPaperMeta();
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${businessId}`);
    if (!raw) return emptyWorkingPaperMeta();
    const parsed = JSON.parse(raw) as Partial<WorkingPaperMeta>;
    return normalizeWorkingPaperMeta(parsed);
  } catch {
    return emptyWorkingPaperMeta();
  }
}

export function saveWorkingPaperMeta(businessId: string, meta: Partial<WorkingPaperMeta>): WorkingPaperMeta {
  const normalized = normalizeWorkingPaperMeta(meta);
  if (typeof window !== "undefined" && businessId) {
    try {
      if (hasWorkingPaperMeta(normalized)) {
        window.localStorage.setItem(`${STORAGE_PREFIX}${businessId}`, JSON.stringify(normalized));
      } else {
        window.localStorage.removeItem(`${STORAGE_PREFIX}${businessId}`);
      }
    } catch {
      // Ignore storage quota or privacy-mode errors; exports still work in-memory.
    }
  }
  return normalized;
}

export function buildWorkingPaperMetaQuery(meta?: Partial<WorkingPaperMeta> | null): string {
  if (!meta) return "";
  const normalized = normalizeWorkingPaperMeta(meta);
  const params = new URLSearchParams();
  for (const [field, queryKey] of FIELD_QUERY_KEYS) {
    const val = normalized[field];
    if (val) params.set(queryKey, val);
  }
  return params.toString();
}

export function parseWorkingPaperMetaParams(searchParams: URLSearchParams): WorkingPaperMeta {
  return normalizeWorkingPaperMeta({
    firmName: searchParams.get("firm_name") ?? "",
    tinNumber: searchParams.get("tin_number") ?? "",
    clientRef: searchParams.get("client_ref") ?? "",
    preparedBy: searchParams.get("prepared_by") ?? "",
    reviewedBy: searchParams.get("reviewed_by") ?? "",
  });
}

export interface BusinessWorkingPaperColumns {
  wp_firm_name?: string | null;
  wp_tin_number?: string | null;
  wp_client_ref?: string | null;
  wp_prepared_by?: string | null;
  wp_reviewed_by?: string | null;
}

export function workingPaperMetaFromBusiness(
  business?: BusinessWorkingPaperColumns | null
): WorkingPaperMeta {
  return normalizeWorkingPaperMeta({
    firmName: business?.wp_firm_name ?? "",
    tinNumber: business?.wp_tin_number ?? "",
    clientRef: business?.wp_client_ref ?? "",
    preparedBy: business?.wp_prepared_by ?? "",
    reviewedBy: business?.wp_reviewed_by ?? "",
  });
}

export function workingPaperMetaToBusinessPatch(
  meta?: Partial<WorkingPaperMeta> | null
): Required<BusinessWorkingPaperColumns> {
  const n = normalizeWorkingPaperMeta(meta);
  return {
    wp_firm_name: n.firmName || null,
    wp_tin_number: n.tinNumber || null,
    wp_client_ref: n.clientRef || null,
    wp_prepared_by: n.preparedBy || null,
    wp_reviewed_by: n.reviewedBy || null,
  };
}
