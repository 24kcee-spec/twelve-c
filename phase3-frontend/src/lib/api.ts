import {
  AccessTokenResponse,
  Business,
  BusinessCompliance,
  CalculationStatus,
  CapitalAllowanceTotals,
  CapitalAssetCreate,
  CapitalAssetOut,
  ConfirmActualPaymentRequest,
  DeleteAccountRequest,
  MfaRequiredResponse,
  MfaSetupResponse,
  MonthlyIncomeEntry,
  MonthlyIncomeEntryOut,
  PluginId,
  PluginLinkUpdate,
  PluginOut,
  QpdCalculationCreate,
  QpdCalculationOut,
  QpdPaymentCreate,
  QpdPaymentOut,
  TinyFishRunRequest,
  TokenPair,
  TaxpayerCategory,
  SpecialQpdCase,
  UserOut,
  ApiError,
} from "./types";

export function extractApiErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 401) {
      if (
        typeof err.detail === "string" &&
        err.detail.trim() &&
        !["Not authenticated", "Session expired, please log in again", "Research session expired"].includes(err.detail.trim())
      ) {
        return err.detail.trim();
      }
      return "Your session expired. Refresh the page or sign in again to continue.";
    }
    if (err.status === 502 || err.status === 503) {
      if (typeof err.detail === "string" && err.detail.trim()) return err.detail.trim();
      return "The server is temporarily unreachable. Please try again in a moment.";
    }
    if (typeof err.detail === "string" && err.detail.trim()) {
      return err.detail.trim();
    }
    if (Array.isArray(err.detail) && err.detail.length > 0) {
      const messages = err.detail
        .map((item) => {
          if (item && typeof item === "object" && "msg" in item) {
            return String((item as { msg?: unknown }).msg ?? "").replace(/^Value error,\s*/i, "").trim();
          }
          return typeof item === "string" ? item.trim() : "";
        })
        .filter(Boolean);
      if (messages.length > 0) return messages.join(" · ");
    }
  }
  if (err instanceof Error && err.message && err.message !== "Request failed") {
    return err.message;
  }
  return fallback;
}
import {
  cacheKeys,
  cachedFetch,
  clearWorkspaceCache,
  invalidateCache,
  invalidateCachePrefix,
  patchCalculationInList,
  patchCompliancePayment,
  readCache,
  removeCalculationFromList,
  seedBusinessesCache,
  writeCache,
} from "./workspaceCache";
import { parseJwtExpMs } from "./authSession";
import { buildWorkingPaperMetaQuery, type WorkingPaperMeta } from "./workingPaperMeta";
import { defaultTaxYear } from "./zimraMath";

const BASE_URL = "/api";

// The access token now lives ONLY in memory - never in localStorage or
// sessionStorage - so it isn't readable by an injected script (XSS). The
// refresh token lives in an httpOnly cookie the browser manages on its own;
// JS never sees it at all. This means the access token doesn't survive a
// hard page refresh by itself - AuthProvider calls /auth/refresh on mount
// (which succeeds off the cookie) to get a fresh one silently.
let accessToken: string | null = null;
let accessTokenExpMs: number | null = null;
let studySessionMode = false;
let sessionInvalidated = false;

const sessionExpiredListeners = new Set<(kind: "user" | "study") => void>();
const accessTokenListeners = new Set<(expMs: number | null) => void>();

export function onSessionExpired(listener: (kind: "user" | "study") => void): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

export function onAccessTokenChange(listener: (expMs: number | null) => void): () => void {
  accessTokenListeners.add(listener);
  return () => {
    accessTokenListeners.delete(listener);
  };
}

export function setAccessToken(token: string | null) {
  accessToken = token;
  accessTokenExpMs = parseJwtExpMs(token);
  if (token !== null) {
    sessionInvalidated = false;
  }
  for (const listener of accessTokenListeners) {
    listener(accessTokenExpMs);
  }
}

export function clearSessionInvalidation() {
  sessionInvalidated = false;
}

export function getAccessTokenExpMs(): number | null {
  return accessTokenExpMs;
}

export function setStudySessionMode(active: boolean) {
  studySessionMode = active;
}

export function hasAccessToken(): boolean {
  return accessToken !== null;
}

function notifySessionExpired() {
  if (sessionInvalidated) return;
  sessionInvalidated = true;
  const kind: "user" | "study" = studySessionMode ? "study" : "user";
  setAccessToken(null);
  for (const listener of sessionExpiredListeners) {
    listener(kind);
  }
}

// Only one refresh should ever be in flight at a time - concurrent 401s and
// mount bootstrap all wait on the same promise instead of racing the backend
// with several refresh calls.
type RefreshOutcome =
  | { ok: true; tokens: AccessTokenResponse }
  | { ok: false; authExpired: boolean };

export type BootstrapRefreshOutcome =
  | { ok: true; isStudyGuest: boolean; tokens: AccessTokenResponse }
  | { ok: false; authExpired: boolean };

let refreshInFlight: Promise<RefreshOutcome> | null = null;
let bootstrapInFlight: Promise<BootstrapRefreshOutcome> | null = null;

export async function bootstrapRefreshSession(
  order: ("user" | "study")[]
): Promise<BootstrapRefreshOutcome> {
  if (order.length === 0) {
    return { ok: false, authExpired: true };
  }
  if (bootstrapInFlight) {
    return bootstrapInFlight;
  }

  bootstrapInFlight = (async (): Promise<BootstrapRefreshOutcome> => {
    if (refreshInFlight) {
      const ongoing = await refreshInFlight;
      if (ongoing.ok) {
        return { ok: true, isStudyGuest: studySessionMode, tokens: ongoing.tokens };
      }
    }

    sessionInvalidated = false;
    let sawTransientFailure = false;

    for (const kind of order) {
      const refreshPath = kind === "study" ? "/auth/study-refresh" : "/auth/refresh";
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const tokens = await rawRequest<AccessTokenResponse>(
            refreshPath,
            { method: "POST" },
            true
          );
          setStudySessionMode(kind === "study");
          setAccessToken(tokens.access_token);
          return { ok: true, isStudyGuest: kind === "study", tokens };
        } catch (err) {
          const isAuthRejection =
            err instanceof ApiError && (err.status === 401 || err.status === 403);
          if (isAuthRejection) {
            break;
          }
          sawTransientFailure = true;
          if (attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 800));
            continue;
          }
        }
      }
    }

    return { ok: false, authExpired: !sawTransientFailure };
  })().finally(() => {
    bootstrapInFlight = null;
  });

  return bootstrapInFlight;
}

async function tryRefresh(): Promise<RefreshOutcome> {
  if (sessionInvalidated) {
    return { ok: false, authExpired: true };
  }
  if (bootstrapInFlight) {
    const boot = await bootstrapInFlight;
    return boot.ok
      ? { ok: true, tokens: boot.tokens }
      : { ok: false, authExpired: boot.authExpired };
  }
  if (!refreshInFlight) {
    const refreshPath = studySessionMode ? "/auth/study-refresh" : "/auth/refresh";
    refreshInFlight = rawRequest<AccessTokenResponse>(refreshPath, { method: "POST" }, true)
      .then((tokens): RefreshOutcome => {
        setAccessToken(tokens.access_token);
        return { ok: true, tokens };
      })
      .catch((err): RefreshOutcome => {
        const authExpired = err instanceof ApiError && (err.status === 401 || err.status === 403);
        if (authExpired) {
          setAccessToken(null);
        }
        return { ok: false, authExpired };
      })
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

export async function refreshActiveSession(): Promise<boolean> {
  if (sessionInvalidated || !hasAccessToken()) return false;
  const outcome = await tryRefresh();
  if (!outcome.ok && outcome.authExpired) {
    notifySessionExpired();
  }
  return outcome.ok;
}

async function rawRequest<T>(path: string, init: RequestInit = {}, skipAuth = false): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((init.headers as Record<string, string>) || {}),
  };

  if (!skipAuth && accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  // credentials: "include" is required so the browser attaches (and
  // accepts) the httpOnly refresh-token cookie on cross-site requests
  // between the Vercel frontend and the Render backend.
  const res = await fetch(`${BASE_URL}${path}`, { ...init, headers, credentials: "include" });

  if (res.status === 204) {
    return undefined as T;
  }

  let body: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  if (!res.ok) {
    const detail =
      body && typeof body === "object" && "detail" in (body as Record<string, unknown>)
        ? (body as Record<string, unknown>).detail
        : body;
    throw new ApiError(res.status, detail);
  }

  return body as T;
}

async function ensureTokenBeforeCall(): Promise<string> {
  if (sessionInvalidated) {
    throw new ApiError(401, "Session expired");
  }
  if (accessToken) {
    return accessToken;
  }
  const outcome = await tryRefresh();
  if (outcome.ok) {
    return outcome.tokens.access_token;
  }
  if (outcome.authExpired) {
    notifySessionExpired();
    throw new ApiError(401, "Session expired");
  }
  throw new ApiError(503, "Service temporarily unavailable");
}

// Wraps rawRequest with a single automatic retry-after-refresh on 401s, for
// authenticated calls only.
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const tokenUsed = await ensureTokenBeforeCall();
  try {
    return await rawRequest<T>(path, init);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      if (sessionInvalidated) {
        throw err;
      }
      if (accessToken && accessToken !== tokenUsed) {
        try {
          return await rawRequest<T>(path, init);
        } catch (retryErr) {
          if (retryErr instanceof ApiError && retryErr.status === 401) {
            const outcome = await tryRefresh();
            if (outcome.ok) {
              try {
                return await rawRequest<T>(path, init);
              } catch (finalErr) {
                if (finalErr instanceof ApiError && finalErr.status === 401) {
                  notifySessionExpired();
                }
                throw finalErr;
              }
            }
            if (outcome.authExpired) {
              notifySessionExpired();
            }
          }
          throw retryErr;
        }
      }
      const outcome = await tryRefresh();
      if (outcome.ok) {
        try {
          return await rawRequest<T>(path, init);
        } catch (retryErr) {
          if (retryErr instanceof ApiError && retryErr.status === 401) {
            notifySessionExpired();
          }
          throw retryErr;
        }
      }
      if (outcome.authExpired) {
        notifySessionExpired();
      }
    }
    throw err;
  }
}

// Blob-downloading counterpart to `request` - same auth-header/401-refresh
// handling, but for endpoints that return a binary file (xlsx/pdf) rather
// than JSON. Reads the filename off Content-Disposition so the browser's
// save dialog offers the same name the server chose (business + tax year),
// instead of a generic path-derived one.
async function rawDownload(path: string, skipAuth = false): Promise<{ blob: Blob; filename: string }> {
  const headers: Record<string, string> = {};
  if (!skipAuth && accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  const res = await fetch(`${BASE_URL}${path}`, { headers, credentials: "include" });

  if (!res.ok) {
    let detail: unknown = null;
    try {
      detail = await res.json();
    } catch {
      // Non-JSON error body (unlikely for these endpoints) - fall back to status text.
    }
    throw new ApiError(res.status, (detail as { detail?: unknown })?.detail ?? res.statusText);
  }

  const disposition = res.headers.get("content-disposition") || "";
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match ? match[1] : "download";
  const blob = await res.blob();
  return { blob, filename };
}

async function downloadFile(path: string): Promise<{ blob: Blob; filename: string }> {
  const tokenUsed = await ensureTokenBeforeCall();
  try {
    return await rawDownload(path);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      if (sessionInvalidated) {
        throw err;
      }
      if (accessToken && accessToken !== tokenUsed) {
        try {
          return await rawDownload(path);
        } catch (retryErr) {
          if (retryErr instanceof ApiError && retryErr.status === 401) {
            const outcome = await tryRefresh();
            if (outcome.ok) {
              return await rawDownload(path);
            }
            if (outcome.authExpired) {
              notifySessionExpired();
            }
          }
          throw retryErr;
        }
      }
      const outcome = await tryRefresh();
      if (outcome.ok) {
        try {
          return await rawDownload(path);
        } catch (retryErr) {
          if (retryErr instanceof ApiError && retryErr.status === 401) {
            notifySessionExpired();
          }
          throw retryErr;
        }
      }
      if (outcome.authExpired) {
        notifySessionExpired();
      }
    }
    throw err;
  }
}

// Triggers the browser's own "Save As" flow for a blob, without navigating
// away from the app - the standard hidden-anchor-click trick.
function triggerBrowserDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const api = {
  // --- Auth ---
  register: (email: string, password: string) =>
    rawRequest<UserOut>("/auth/register", { method: "POST", body: JSON.stringify({ email, password }) }, true),

  login: (email: string, password: string) =>
    rawRequest<TokenPair | AccessTokenResponse | MfaRequiredResponse>(
      "/auth/login",
      { method: "POST", body: JSON.stringify({ email, password }) },
      true
    ),

  mfaLogin: (mfaPendingToken: string, totpCode: string) =>
    rawRequest<AccessTokenResponse>(
      "/auth/mfa/login",
      { method: "POST", body: JSON.stringify({ mfa_pending_token: mfaPendingToken, totp_code: totpCode }) },
      true
    ),

  googleAuth: (idToken: string) =>
    rawRequest<TokenPair | AccessTokenResponse | MfaRequiredResponse>(
      "/auth/google",
      { method: "POST", body: JSON.stringify({ id_token: idToken }) },
      true
    ),

  refresh: () => rawRequest<AccessTokenResponse>("/auth/refresh", { method: "POST" }, true),

  // Anonymous research sessions use a separate httpOnly refresh cookie.
  // Their business and tax data still use the ordinary authenticated API.
  createStudySession: () =>
    rawRequest<AccessTokenResponse>("/auth/study-session", { method: "POST" }, true),

  refreshStudySession: () =>
    rawRequest<AccessTokenResponse>("/auth/study-refresh", { method: "POST" }, true),

  logoutStudySession: async () => {
    sessionInvalidated = true;
    try {
      await rawRequest<void>("/auth/study-logout", { method: "POST" }, true);
    } catch {
      // Best-effort - clear the in-memory guest token even if the API is offline.
    }
    clearWorkspaceCache();
    setAccessToken(null);
  },

  logout: async () => {
    sessionInvalidated = true;
    try {
      await rawRequest("/auth/logout", { method: "POST" }, true);
    } catch {
      // Best-effort - clear the in-memory token regardless of server outcome.
    }
    clearWorkspaceCache();
    setAccessToken(null);
  },

  me: () => request<UserOut>("/auth/me"),

  deleteAccount: (payload: DeleteAccountRequest) =>
    request<void>("/auth/me", { method: "DELETE", body: JSON.stringify(payload) }),

  verifyEmail: (email: string, code: string) =>
    rawRequest<{ message: string }>(
      "/auth/verify-email",
      { method: "POST", body: JSON.stringify({ email, code }) },
      true
    ),

  resendVerification: (email: string) =>
    rawRequest<{ message: string }>(
      "/auth/resend-verification",
      { method: "POST", body: JSON.stringify({ email }) },
      true
    ),

  forgotPassword: (email: string) =>
    rawRequest<{ message: string }>(
      "/auth/forgot-password",
      { method: "POST", body: JSON.stringify({ email }) },
      true
    ),

  resetPassword: (email: string, code: string, newPassword: string) =>
    rawRequest<{ message: string }>(
      "/auth/reset-password",
      { method: "POST", body: JSON.stringify({ email, code, new_password: newPassword }) },
      true
    ),

  // --- MFA management (authenticated) ---
  mfaSetup: () => request<MfaSetupResponse>("/auth/mfa/setup", { method: "POST" }),
  mfaVerify: (code: string) =>
    request<{ mfa_enabled: boolean }>("/auth/mfa/verify", { method: "POST", body: JSON.stringify({ totp_code: code }) }),
  mfaDisable: (code: string) =>
    request<{ mfa_enabled: boolean }>("/auth/mfa/disable", { method: "POST", body: JSON.stringify({ totp_code: code }) }),

  // --- Synchronous cache readers & background prefetcher ---
  peekBusinesses: () => readCache<Business[]>(cacheKeys.businesses()),
  peekBusiness: (id: string) => readCache<Business>(cacheKeys.business(id)),
  peekCalculations: (businessId: string) =>
    readCache<QpdCalculationOut[]>(cacheKeys.calculations(businessId)),
  peekCompliance: (businessId: string, taxYear: number) =>
    readCache<BusinessCompliance>(cacheKeys.compliance(businessId, taxYear)),
  peekMonthlyIncome: (businessId: string, taxYear: number) =>
    readCache<MonthlyIncomeEntryOut[]>(cacheKeys.monthlyIncome(businessId, taxYear)),
  peekAssets: (businessId: string) => readCache<CapitalAssetOut[]>(cacheKeys.assets(businessId)),
  peekAllowanceTotals: (businessId: string, taxYear: number) =>
    readCache<CapitalAllowanceTotals>(cacheKeys.allowance(businessId, taxYear)),

  prefetchBusinessWorkspace: (businessId: string, taxYear?: number) => {
    if (sessionInvalidated || !accessToken) return;
    void api.getBusiness(businessId).catch(() => {});
    void api
      .listCalculations(businessId)
      .then((calcs) => {
        if (sessionInvalidated || !accessToken) return;
        const year = taxYear ?? calcs[0]?.tax_year ?? defaultTaxYear();
        void api.getCompliance(businessId, year).catch(() => {});
        void api.getMonthlyIncome(businessId, year).catch(() => {});
      })
      .catch(() => {});
  },

  // --- Businesses ---
  listBusinesses: async (opts?: { force?: boolean }) => {
    const data = await cachedFetch(
      cacheKeys.businesses(),
      () => request<Business[]>("/businesses"),
      { force: opts?.force }
    );
    seedBusinessesCache(data);
    return data;
  },
  createBusiness: async (payload: Partial<Business> & { name: string }) => {
    const created = await request<Business>("/businesses", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const prev = readCache<Business[]>(cacheKeys.businesses());
    writeCache(cacheKeys.business(created.id), created);
    if (prev) {
      writeCache(cacheKeys.businesses(), [created, ...prev.filter((b) => b.id !== created.id)]);
    } else {
      invalidateCache(cacheKeys.businesses());
    }
    return created;
  },
  getBusiness: (id: string, opts?: { force?: boolean }) =>
    cachedFetch(cacheKeys.business(id), () => request<Business>(`/businesses/${id}`), {
      force: opts?.force,
    }),
  deleteBusiness: async (id: string) => {
    await request<void>(`/businesses/${id}`, { method: "DELETE" });
    invalidateCachePrefix(`business:${id}`);
    const prev = readCache<Business[]>(cacheKeys.businesses());
    if (prev) {
      writeCache(
        cacheKeys.businesses(),
        prev.filter((b) => b.id !== id)
      );
    }
  },

  updateBusiness: async (
    id: string,
    payload: Partial<{
      name: string;
      default_exchange_rate: number;
      default_tax_rate: number;
      default_aids_levy_rate: number;
      taxpayer_category: TaxpayerCategory;
      special_qpd_case: SpecialQpdCase;
      registered_with_zimra: boolean;
      notice58_trade_type: string | null;
      years_in_operation: number | null;
      manufacturing_export_percent: number | null;
      wp_firm_name: string | null;
      wp_tin_number: string | null;
      wp_client_ref: string | null;
      wp_prepared_by: string | null;
      wp_reviewed_by: string | null;
    }>
  ) => {
    const updated = await request<Business>(`/businesses/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    writeCache(cacheKeys.business(id), updated);
    const prev = readCache<Business[]>(cacheKeys.businesses());
    if (prev) {
      writeCache(
        cacheKeys.businesses(),
        prev.map((b) => (b.id === updated.id ? updated : b))
      );
    }
    return updated;
  },

  // --- QPD calculations ---
  listCalculations: (
    businessId: string,
    opts?: {
      force?: boolean;
      status?: CalculationStatus | "all";
      taxYear?: number;
      limit?: number;
      offset?: number;
    }
  ) => {
    const params = new URLSearchParams();
    if (opts?.status) params.set("status", opts.status);
    if (opts?.taxYear !== undefined) params.set("tax_year", String(opts.taxYear));
    if (opts?.limit !== undefined) params.set("limit", String(opts.limit));
    if (opts?.offset !== undefined) params.set("offset", String(opts.offset));
    const qs = params.toString();
    if (qs) {
      return request<QpdCalculationOut[]>(`/businesses/${businessId}/qpd-calculations?${qs}`);
    }
    return cachedFetch(
      cacheKeys.calculations(businessId),
      () => request<QpdCalculationOut[]>(`/businesses/${businessId}/qpd-calculations`),
      { force: opts?.force }
    );
  },
  createCalculation: async (businessId: string, payload: QpdCalculationCreate) => {
    const created = await request<QpdCalculationOut>(`/businesses/${businessId}/qpd-calculations`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const prev = readCache<QpdCalculationOut[]>(cacheKeys.calculations(businessId));
    if (prev) {
      const updatedPrev = prev.map((c) =>
        c.tax_year === created.tax_year &&
        c.quarter === created.quarter &&
        (c.status ?? "active") === "active" &&
        c.id !== created.id
          ? { ...c, status: "superseded" as const, superseded_by_id: created.id }
          : c
      );
      const next = patchCalculationInList(updatedPrev, created);
      if (next) writeCache(cacheKeys.calculations(businessId), next);
    }
    invalidateCache(cacheKeys.compliance(businessId, created.tax_year));
    return created;
  },
  listPayments: (businessId: string, calculationId: string) =>
    request<QpdPaymentOut[]>(`/businesses/${businessId}/qpd-calculations/${calculationId}/payments`),
  addPayment: async (
    businessId: string,
    calculationId: string,
    payload: QpdPaymentCreate
  ) => {
    const idempotencyKey =
      payload.idempotency_key?.trim() ||
      (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const payment = await request<QpdPaymentOut>(
      `/businesses/${businessId}/qpd-calculations/${calculationId}/payments`,
      {
        method: "POST",
        headers: {
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ ...payload, idempotency_key: idempotencyKey }),
      }
    );
    const updated = await request<QpdCalculationOut>(
      `/businesses/${businessId}/qpd-calculations/${calculationId}`
    );
    const prevCalcs = readCache<QpdCalculationOut[]>(cacheKeys.calculations(businessId));
    const nextCalcs = patchCalculationInList(prevCalcs, updated);
    if (nextCalcs) writeCache(cacheKeys.calculations(businessId), nextCalcs);
    invalidateCache(cacheKeys.compliance(businessId, updated.tax_year));
    return { payment, calculation: updated };
  },
  voidCalculation: async (businessId: string, calculationId: string) => {
    const updated = await request<QpdCalculationOut>(
      `/businesses/${businessId}/qpd-calculations/${calculationId}/void`,
      { method: "POST" }
    );
    const prevCalcs = readCache<QpdCalculationOut[]>(cacheKeys.calculations(businessId));
    const nextCalcs = patchCalculationInList(prevCalcs, updated);
    if (nextCalcs) writeCache(cacheKeys.calculations(businessId), nextCalcs);
    invalidateCache(cacheKeys.compliance(businessId, updated.tax_year));
    return updated;
  },
  // Records what was genuinely paid to ZIMRA for a quarter - the next
  // quarter's calculation auto-sums this (not the seeded estimate) to
  // work out what's actually still owed.
  confirmActualPayment: async (
    businessId: string,
    calculationId: string,
    payload: ConfirmActualPaymentRequest
  ) => {
    const updated = await request<QpdCalculationOut>(
      `/businesses/${businessId}/qpd-calculations/${calculationId}/confirm-payment`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    );
    const prevCalcs = readCache<QpdCalculationOut[]>(cacheKeys.calculations(businessId));
    const nextCalcs = patchCalculationInList(prevCalcs, updated);
    if (nextCalcs) writeCache(cacheKeys.calculations(businessId), nextCalcs);

    const prevCompliance = readCache<BusinessCompliance>(
      cacheKeys.compliance(businessId, updated.tax_year)
    );
    const nextCompliance = patchCompliancePayment(
      prevCompliance,
      updated.id,
      updated.actual_usd_paid ?? payload.actual_usd_paid,
      updated.actual_zig_paid ?? payload.actual_zig_paid,
      updated.payment_confirmed_at ?? undefined
    );
    if (nextCompliance) {
      writeCache(cacheKeys.compliance(businessId, updated.tax_year), nextCompliance);
    }
    return updated;
  },
  deleteCalculation: async (businessId: string, calculationId: string) => {
    await request<void>(`/businesses/${businessId}/qpd-calculations/${calculationId}`, {
      method: "DELETE",
    });
    const prevCalcs = readCache<QpdCalculationOut[]>(cacheKeys.calculations(businessId));
    const nextCalcs = removeCalculationFromList(prevCalcs, calculationId);
    if (nextCalcs) writeCache(cacheKeys.calculations(businessId), nextCalcs);
    invalidateCachePrefix(`business:${businessId}:compliance:`);
  },

  // --- Capital asset register ---
  listAssets: (businessId: string, opts?: { force?: boolean }) =>
    cachedFetch(cacheKeys.assets(businessId), () => request<CapitalAssetOut[]>(`/businesses/${businessId}/assets`), {
      force: opts?.force,
    }),
  createAsset: async (businessId: string, payload: CapitalAssetCreate) => {
    const created = await request<CapitalAssetOut>(`/businesses/${businessId}/assets`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const prev = readCache<CapitalAssetOut[]>(cacheKeys.assets(businessId));
    if (prev) writeCache(cacheKeys.assets(businessId), [...prev, created]);
    invalidateCachePrefix(`business:${businessId}:allowance:`);
    return created;
  },
  deleteAsset: async (businessId: string, assetId: string) => {
    await request<void>(`/businesses/${businessId}/assets/${assetId}`, { method: "DELETE" });
    const prev = readCache<CapitalAssetOut[]>(cacheKeys.assets(businessId));
    if (prev) {
      writeCache(
        cacheKeys.assets(businessId),
        prev.filter((a) => a.id !== assetId)
      );
    }
    invalidateCachePrefix(`business:${businessId}:allowance:`);
  },
  getAllowanceTotals: (businessId: string, taxYear: number, opts?: { force?: boolean }) =>
    cachedFetch(
      cacheKeys.allowance(businessId, taxYear),
      () => request<CapitalAllowanceTotals>(`/businesses/${businessId}/assets/allowance?tax_year=${taxYear}`),
      { force: opts?.force }
    ),

  // --- Monthly rolling income ---
  getMonthlyIncome: (businessId: string, taxYear: number, opts?: { force?: boolean }) =>
    cachedFetch(
      cacheKeys.monthlyIncome(businessId, taxYear),
      () => request<MonthlyIncomeEntryOut[]>(`/businesses/${businessId}/monthly-income/${taxYear}`),
      { force: opts?.force }
    ),
  saveMonthlyIncome: async (businessId: string, taxYear: number, entries: MonthlyIncomeEntry[]) => {
    const saved = await request<MonthlyIncomeEntryOut[]>(
      `/businesses/${businessId}/monthly-income/${taxYear}`,
      {
        method: "PUT",
        body: JSON.stringify({ tax_year: taxYear, entries }),
      }
    );
    writeCache(cacheKeys.monthlyIncome(businessId, taxYear), saved);
    return saved;
  },

  // --- QPD payment reconciliation; no statutory compliance or penalty determination. ---
  getCompliance: (businessId: string, taxYear: number, opts?: { force?: boolean }) =>
    cachedFetch(
      cacheKeys.compliance(businessId, taxYear),
      () => request<BusinessCompliance>(`/businesses/${businessId}/compliance?tax_year=${taxYear}`),
      { force: opts?.force }
    ),

  // --- Working Papers exports (live-formula Excel + professional PDF) ---
  downloadWorkingPapersExcel: async (
    businessId: string,
    taxYear: number,
    meta?: Partial<WorkingPaperMeta>
  ) => {
    const metaQs = buildWorkingPaperMetaQuery(meta);
    const suffix = metaQs ? `&${metaQs}` : "";
    const { blob, filename } = await downloadFile(
      `/businesses/${businessId}/export/excel?tax_year=${taxYear}${suffix}`
    );
    triggerBrowserDownload(blob, filename);
  },
  downloadWorkingPapersPdf: async (
    businessId: string,
    taxYear: number,
    meta?: Partial<WorkingPaperMeta>
  ) => {
    const metaQs = buildWorkingPaperMetaQuery(meta);
    const suffix = metaQs ? `&${metaQs}` : "";
    const { blob, filename } = await downloadFile(
      `/businesses/${businessId}/export/pdf?tax_year=${taxYear}${suffix}`
    );
    triggerBrowserDownload(blob, filename);
  },

  // --- Platform Connector Plugins ---
  peekPlugins: () => readCache<PluginOut[]>(cacheKeys.plugins()),
  listPlugins: (opts?: { force?: boolean }) =>
    cachedFetch(cacheKeys.plugins(), () => request<PluginOut[]>("/plugins"), {
      force: opts?.force,
    }),
  updatePlugin: async (provider: PluginId, payload: PluginLinkUpdate) => {
    const updated = await request<PluginOut>(`/plugins/${provider}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    const prev = readCache<PluginOut[]>(cacheKeys.plugins());
    if (prev) {
      writeCache(
        cacheKeys.plugins(),
        prev.map((p) => (p.id === updated.id ? updated : p))
      );
    }
    return updated;
  },
  syncPlugin: async (provider: PluginId) => {
    const updated = await request<PluginOut>(`/plugins/${provider}/sync`, {
      method: "POST",
    });
    const prev = readCache<PluginOut[]>(cacheKeys.plugins());
    if (prev) {
      writeCache(
        cacheKeys.plugins(),
        prev.map((p) => (p.id === updated.id ? updated : p))
      );
    }
    return updated;
  },
  triggerRenderDeploy: async () => {
    const updated = await request<PluginOut>("/plugins/render/deploy", {
      method: "POST",
    });
    const prev = readCache<PluginOut[]>(cacheKeys.plugins());
    if (prev) {
      writeCache(
        cacheKeys.plugins(),
        prev.map((p) => (p.id === updated.id ? updated : p))
      );
    }
    return updated;
  },
  runTinyFishAgent: async (payload: TinyFishRunRequest) => {
    const updated = await request<PluginOut>("/plugins/tinyfish/run", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const prev = readCache<PluginOut[]>(cacheKeys.plugins());
    if (prev) {
      writeCache(
        cacheKeys.plugins(),
        prev.map((p) => (p.id === updated.id ? updated : p))
      );
    }
    return updated;
  },
};