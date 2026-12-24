import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  createJwt,
  decryptMfaSecret,
  encryptMfaSecret,
  generateOtp6,
  generateQrCodeDataUri,
  generateTotpSecret,
  getJwtSecret,
  getProvisioningUri,
  hashPassword,
  hmacOtpHex,
  sendCodeEmail,
  sha256Hex,
  verifyJwt,
  verifyJwtClaims,
  verifyOtpHmac,
  verifyPassword,
  verifyTotpCodeWithStep,
} from "@/lib/server/auth";
import { getBackendTargetPath, rewriteUpstreamSetCookie } from "@/lib/server/proxyCookies";
import { isStatelessPluginRequest } from "@/lib/server/persistencePolicy";
import {
  ensurePgSchema,
  pgCheckSlidingWindowRateLimit,
  pgConfirmCalculationPayment,
  pgConfirmCalculationPaymentAtomic,
  pgConsumeMfaChallenge,
  pgConsumeRefreshToken,
  pgCreateCalculationAndSupersedeAtomic,
  pgDeleteAsset,
  pgDeleteBusiness,
  pgDeleteCalculation,
  pgDeleteUser,
  pgFindUserByEmail,
  pgFindUserByGoogleId,
  pgGetCalculation,
  pgGetMonthlyIncome,
  pgGetOwnedBusiness,
  pgGetRefreshToken,
  pgGetUserById,
  pgInsertAsset,
  pgInsertCalculation,
  pgInsertPayment,
  pgListAssets,
  pgListBusinesses,
  pgListCalculations,
  pgRecordMfaTotpStep,
  pgRecordPaymentAtomic,
  pgRevokeAllTokensForUser,
  pgSaveMonthlyIncome,
  pgSaveRefreshToken,
  pgSupersedeQuarterCalculations,
  pgUpsertBusiness,
  pgUpsertUser,
  pgVoidCalculation,
  pgVoidCalculationAtomic,
  PgUnavailableError,
} from "@/lib/server/pgAdapter";
import { checkSlidingWindowRateLimit } from "@/lib/server/rateLimit";
import { evaluateRefreshToken } from "@/lib/server/refreshPolicy";
import {
  findUserByEmail as memFindUserByEmail,
  findUserByGoogleId as memFindUserByGoogleId,
  getStore,
  newId,
  StoredAsset,
  StoredBusiness,
  StoredCalculation,
  StoredPayment,
  StoredRefreshToken,
  StoredUser,
  toUserOut,
  VALID_ASSET_CATEGORIES,
} from "@/lib/server/store";
import {
  type EngineQpdInput,
  assessAccuracyDual,
  calculateQpd,
  computeCapitalAllowance,
  defaultTaxYear,
  getNotice58FixedQpdAmount,
  getSupportedTaxYears,
  getTaxRules,
  resolveTaxpayerTaxRate,
  resolveWithholdingBreakdown,
  validateTaxpayerProfile,
} from "@/lib/server/zimraEngine";
import {
  isRenderDeployAuthorized,
  isValidPluginId,
  listPluginsForUser,
  runTinyFishForUser,
  syncPluginForUser,
  triggerRenderDeployForUser,
  updatePluginForUser,
} from "@/lib/server/plugins";
import {
  AssetCategory,
  CalculationStatus,
  CurrencyExpensesIn,
  CurrencyTaxAdjustmentsIn,
  MonthlyIncomeEntry,
  MonthlyIncomeEntryOut,
  PluginLinkUpdate,
  QpdStoredInput,
  SpecialQpdCase,
  TaxpayerCategory,
} from "@/lib/types";

export const dynamic = "force-dynamic";

const REFRESH_COOKIE = "refresh_token";
const STUDY_REFRESH_COOKIE = "study_refresh_token";
const PRESENCE_COOKIE = "twelvec_session_presence";
const COOKIE_PATH = "/api/auth";
const ACCESS_TTL_SEC = (Number(process.env.ACCESS_TOKEN_EXPIRE_MINUTES) || 15) * 60;
const REFRESH_TTL_DAYS = Number(process.env.REFRESH_TOKEN_EXPIRE_DAYS) || 7;
const CODE_EXPIRE_MS = (Number(process.env.EMAIL_VERIFICATION_CODE_EXPIRE_MINUTES) || 15) * 60 * 1000;

function jsonError(status: number, detail: string) {
  return NextResponse.json({ detail }, { status });
}

function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

async function checkSharedRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
) {
  if (await ensurePgSchema()) {
    return pgCheckSlidingWindowRateLimit(key, maxRequests, windowMs);
  }
  return checkSlidingWindowRateLimit(key, maxRequests, windowMs);
}

async function enforceAuthRateLimit(
  req: NextRequest,
  bucket: string,
  maxIpRequests: number,
  windowMs: number,
  email?: string,
  maxEmailRequests = 10
): Promise<NextResponse | null> {
  const ip = getClientIp(req);
  const ipCheck = await checkSharedRateLimit(`auth:${bucket}:ip:${ip}`, maxIpRequests, windowMs);
  if (!ipCheck.allowed) {
    return NextResponse.json(
      { detail: "Too many requests. Please wait before trying again." },
      { status: 429, headers: { "Retry-After": String(ipCheck.retryAfterSec) } }
    );
  }
  const cleanEmail = (email || "").trim().toLowerCase();
  if (cleanEmail) {
    const emailCheck = await checkSharedRateLimit(
      `auth:${bucket}:email:${cleanEmail}`,
      maxEmailRequests,
      windowMs
    );
    if (!emailCheck.allowed) {
      return NextResponse.json(
        { detail: "Too many requests for this email. Please wait before trying again." },
        { status: 429, headers: { "Retry-After": String(emailCheck.retryAfterSec) } }
      );
    }
  }
  return null;
}

function isSecureRequest(req: NextRequest): boolean {
  const proto = req.headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim() === "https";
  return req.url.startsWith("https://");
}

function cookieOptions(req: NextRequest, maxAge?: number, path = COOKIE_PATH, httpOnly = true) {
  const secure = isSecureRequest(req);
  return {
    httpOnly,
    path,
    secure,
    sameSite: (secure ? "none" : "lax") as "none" | "lax",
    ...(maxAge !== undefined ? { maxAge } : {}),
  };
}

function clearAuthCookie(
  req: NextRequest,
  res: NextResponse,
  name: string,
  path = COOKIE_PATH,
  httpOnly = true
) {
  res.cookies.set(name, "", cookieOptions(req, 0, path, httpOnly));
}

function checkSameOriginCookiePost(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  const referer = req.headers.get("referer");
  const candidate = origin || referer;
  if (!candidate) {
    return process.env.NODE_ENV !== "production";
  }
  const rawHost = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (!rawHost) return false;
  const host = rawHost.split(",")[0].trim().toLowerCase();
  if (!host) return false;
  try {
    const parsedOrigin = new URL(candidate);
    if (parsedOrigin.host.toLowerCase() === host) return true;
    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "").trim();
    if (siteUrl) {
      const parsedSite = new URL(siteUrl);
      if (parsedOrigin.origin.toLowerCase() === parsedSite.origin.toLowerCase()) return true;
    }
    return false;
  } catch {
    return false;
  }
}

// --- Unified persistence helpers (PostgreSQL when DATABASE_URL set, else in-memory store) ---
async function dbGetUserById(id: string): Promise<StoredUser | null> {
  if (await ensurePgSchema()) return pgGetUserById(id);
  return getStore().users.get(id) ?? null;
}

async function dbFindUserByEmail(email: string): Promise<StoredUser | null> {
  if (await ensurePgSchema()) return pgFindUserByEmail(email);
  return memFindUserByEmail(email) ?? null;
}

async function dbFindUserByGoogleId(googleId: string): Promise<StoredUser | null> {
  if (await ensurePgSchema()) return pgFindUserByGoogleId(googleId);
  return memFindUserByGoogleId(googleId) ?? null;
}

async function dbSaveUser(u: StoredUser): Promise<void> {
  if (await ensurePgSchema()) {
    await pgUpsertUser(u);
  } else {
    getStore().users.set(u.id, u);
  }
}

async function dbDeleteUserCascade(userId: string): Promise<void> {
  if (await ensurePgSchema()) {
    await pgDeleteUser(userId);
    return;
  }
  const store = getStore();
  for (const [bId, b] of store.businesses.entries()) {
    if (b.userId === userId) {
      store.businesses.delete(bId);
      for (const [cId, c] of store.calculations.entries()) {
        if (c.business_id === bId) store.calculations.delete(cId);
      }
      for (const [aId, a] of store.assets.entries()) {
        if (a.business_id === bId) store.assets.delete(aId);
      }
      for (const k of store.monthlyIncome.keys()) {
        if (k.startsWith(`${bId}:`)) store.monthlyIncome.delete(k);
      }
    }
  }
  for (const k of store.pluginLinks.keys()) {
    if (k.startsWith(`${userId}:`)) store.pluginLinks.delete(k);
  }
  for (const rec of store.refreshTokens.values()) {
    if (rec.userId === userId) rec.revoked = true;
  }
  store.users.delete(userId);
}

async function dbIssueRefreshToken(userId: string): Promise<string> {
  const raw = crypto.randomBytes(48).toString("base64url");
  const rec: StoredRefreshToken = {
    tokenHash: sha256Hex(raw),
    userId,
    expiresAt: Date.now() + REFRESH_TTL_DAYS * 86400 * 1000,
    revoked: false,
    rotatedAt: null,
  };
  if (await ensurePgSchema()) {
    await pgSaveRefreshToken(rec);
  } else {
    getStore().refreshTokens.set(rec.tokenHash, rec);
  }
  return raw;
}

async function dbGetRefreshRecordByRaw(
  rawToken: string | undefined
): Promise<StoredRefreshToken | null> {
  if (!rawToken) return null;
  const hash = sha256Hex(rawToken);
  return (await ensurePgSchema())
    ? await pgGetRefreshToken(hash)
    : (getStore().refreshTokens.get(hash) ?? null);
}

async function dbConsumeRefreshTokenRecord(
  rawToken: string | undefined
): Promise<{ rec: StoredRefreshToken | null; disposition: ReturnType<typeof evaluateRefreshToken> }> {
  if (!rawToken) return { rec: null, disposition: "reject" };
  const hash = sha256Hex(rawToken);
  const now = Date.now();
  if (await ensurePgSchema()) {
    const consumed = await pgConsumeRefreshToken(hash, now);
    if (consumed) return { rec: consumed, disposition: "issue_fresh_and_rotate" };
    const existing = await pgGetRefreshToken(hash);
    const disp = evaluateRefreshToken(existing, now);
    return {
      rec: disp === "grace_reissue" ? existing : null,
      disposition: disp === "grace_reissue" ? "grace_reissue" : "reject",
    };
  }
  const existing = getStore().refreshTokens.get(hash) ?? null;
  const disp = evaluateRefreshToken(existing, now);
  if (existing && disp === "issue_fresh_and_rotate") {
    existing.revoked = true;
    existing.rotatedAt = now;
    getStore().refreshTokens.set(existing.tokenHash, existing);
  }
  return {
    rec: disp !== "reject" ? existing : null,
    disposition: disp,
  };
}

async function dbHardRevokeRefreshToken(rec: StoredRefreshToken): Promise<void> {
  rec.revoked = true;
  rec.rotatedAt = null;
  if (await ensurePgSchema()) {
    await pgSaveRefreshToken(rec);
  } else {
    getStore().refreshTokens.set(rec.tokenHash, rec);
  }
}

async function dbRevokeAllTokensForUser(userId: string): Promise<void> {
  if (await ensurePgSchema()) {
    await pgRevokeAllTokensForUser(userId);
    return;
  }
  for (const rec of getStore().refreshTokens.values()) {
    if (rec.userId === userId) {
      rec.revoked = true;
      rec.rotatedAt = null;
    }
  }
}

async function dbListBusinesses(userId: string): Promise<StoredBusiness[]> {
  if (await ensurePgSchema()) return pgListBusinesses(userId);
  return Array.from(getStore().businesses.values())
    .filter((b) => b.userId === userId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

async function dbGetOwnedBusiness(userId: string, businessId: string): Promise<StoredBusiness | null> {
  if (await ensurePgSchema()) return pgGetOwnedBusiness(userId, businessId);
  const b = getStore().businesses.get(businessId);
  if (!b || b.userId !== userId) return null;
  return b;
}

async function dbSaveBusiness(b: StoredBusiness): Promise<void> {
  if (await ensurePgSchema()) {
    await pgUpsertBusiness(b);
  } else {
    getStore().businesses.set(b.id, b);
  }
}

async function dbDeleteBusinessCascade(userId: string, businessId: string): Promise<void> {
  if (await ensurePgSchema()) {
    await pgDeleteBusiness(userId, businessId);
    return;
  }
  const store = getStore();
  store.businesses.delete(businessId);
  for (const [cId, c] of store.calculations.entries()) {
    if (c.business_id === businessId) store.calculations.delete(cId);
  }
  for (const [pId, p] of store.payments.entries()) {
    if (p.business_id === businessId) store.payments.delete(pId);
  }
  for (const [aId, a] of store.assets.entries()) {
    if (a.business_id === businessId) store.assets.delete(aId);
  }
  for (const k of store.monthlyIncome.keys()) {
    if (k.startsWith(`${businessId}:`)) store.monthlyIncome.delete(k);
  }
}

function netLedgerTotals(payments: StoredPayment[]): { usd: number; zig: number } {
  let usd = 0;
  let zig = 0;
  for (const p of payments) {
    const signed = p.is_reversal ? -p.amount : p.amount;
    if (p.currency === "USD") usd += signed;
    else if (p.currency === "ZIG") zig += signed;
  }
  return {
    usd: Math.round(usd * 100) / 100,
    zig: Math.round(zig * 100) / 100,
  };
}

async function dbListCalculations(
  businessId: string,
  filter?: { status?: CalculationStatus | "all"; taxYear?: number; limit?: number; offset?: number }
): Promise<StoredCalculation[]> {
  if (await ensurePgSchema()) return pgListCalculations(businessId, filter);
  let rows = Array.from(getStore().calculations.values())
    .filter((c) => c.business_id === businessId)
    .map((c) => ({
      ...c,
      status: c.status ?? "active",
      superseded_by_id: c.superseded_by_id ?? null,
      voided_at: c.voided_at ?? null,
      payments: c.payments ?? [],
    }));
  if (filter?.status && filter.status !== "all") {
    rows = rows.filter((c) => (c.status ?? "active") === filter.status);
  }
  if (filter?.taxYear !== undefined) {
    rows = rows.filter((c) => c.tax_year === filter.taxYear);
  }
  rows.sort((a, b) => {
    if (b.tax_year !== a.tax_year) return b.tax_year - a.tax_year;
    const tDiff = new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    if (tDiff !== 0) return tDiff;
    return b.id.localeCompare(a.id);
  });
  const offset = filter?.offset ?? 0;
  if (filter?.limit !== undefined) {
    return rows.slice(offset, offset + filter.limit);
  }
  return offset > 0 ? rows.slice(offset) : rows;
}

async function dbGetCalculation(businessId: string, calcId: string): Promise<StoredCalculation | null> {
  if (await ensurePgSchema()) return pgGetCalculation(businessId, calcId);
  const c = getStore().calculations.get(calcId);
  if (!c || c.business_id !== businessId) return null;
  return {
    ...c,
    status: c.status ?? "active",
    superseded_by_id: c.superseded_by_id ?? null,
    voided_at: c.voided_at ?? null,
    payments: c.payments ?? [],
  };
}

async function dbInsertCalculation(record: StoredCalculation): Promise<void> {
  if (await ensurePgSchema()) {
    await pgInsertCalculation(record);
    for (const p of record.payments ?? []) {
      await pgInsertPayment(p);
    }
  } else {
    getStore().calculations.set(record.id, record);
    for (const p of record.payments ?? []) {
      getStore().payments.set(p.id, p);
    }
  }
}

async function dbSupersedeQuarterCalculations(
  businessId: string,
  taxYear: number,
  quarter: number,
  supersededById: string
): Promise<void> {
  if (await ensurePgSchema()) {
    await pgSupersedeQuarterCalculations(businessId, taxYear, quarter, supersededById);
    return;
  }
  for (const c of getStore().calculations.values()) {
    if (
      c.business_id === businessId &&
      c.tax_year === taxYear &&
      c.quarter === quarter &&
      (c.status ?? "active") === "active" &&
      c.id !== supersededById
    ) {
      c.status = "superseded";
      c.superseded_by_id = supersededById;
    }
  }
}

async function dbVoidCalculation(businessId: string, calcId: string): Promise<StoredCalculation | null> {
  if (await ensurePgSchema()) {
    return pgVoidCalculation(businessId, calcId);
  }
  const c = getStore().calculations.get(calcId);
  if (!c || c.business_id !== businessId) return null;
  c.status = "voided";
  c.voided_at = new Date().toISOString();
  return { ...c, payments: c.payments ?? [] };
}

async function dbRecordPayment(
  calc: StoredCalculation,
  payment: StoredPayment
): Promise<StoredCalculation | null> {
  const nextPayments = [...(calc.payments ?? []), payment];
  const net = netLedgerTotals(nextPayments);
  const hasNet = net.usd > 0 || net.zig > 0;
  const usdVal = hasNet ? Math.max(0, net.usd) : null;
  const zigVal = hasNet ? Math.max(0, net.zig) : null;
  const confirmedAt = hasNet ? new Date().toISOString() : null;

  if (await ensurePgSchema()) {
    await pgInsertPayment(payment);
    return pgConfirmCalculationPayment(calc.business_id, calc.id, usdVal, zigVal, confirmedAt);
  }
  const stored = getStore().calculations.get(calc.id);
  if (!stored || stored.business_id !== calc.business_id) return null;
  stored.payments = [...(stored.payments ?? []), payment];
  getStore().payments.set(payment.id, payment);
  stored.actual_usd_paid = usdVal;
  stored.actual_zig_paid = zigVal;
  stored.payment_confirmed_at = confirmedAt;
  return { ...stored };
}

async function dbConfirmCalculationPayment(
  businessId: string,
  calcId: string,
  usd: number,
  zig: number,
  confirmedAt: string,
  meta?: { paymentDate?: string; reference?: string | null; evidenceReference?: string | null; userId?: string }
): Promise<StoredCalculation | null> {
  if (await ensurePgSchema()) {
    const pgRes = await pgConfirmCalculationPaymentAtomic(businessId, calcId, usd, zig, confirmedAt, {
      paymentDate: meta?.paymentDate,
      reference: meta?.reference,
      evidenceReference: meta?.evidenceReference,
      userId: meta?.userId,
    });
    if (pgRes.kind === "not_found") return null;
    if (pgRes.kind === "conflict") throw new Error(pgRes.detail);
    return pgRes.calculation;
  }

  const existing = await dbGetCalculation(businessId, calcId);
  if (!existing) return null;
  const currentNet = netLedgerTotals(existing.payments ?? []);
  const deltaUsd = Math.round((usd - currentNet.usd) * 100) / 100;
  const deltaZig = Math.round((zig - currentNet.zig) * 100) / 100;
  const payDate = meta?.paymentDate || new Date().toISOString().slice(0, 10);
  const ref = meta?.reference?.trim() || "Quick total reconciliation adjustment";
  const evidenceRef = meta?.evidenceReference?.trim() || null;
  const nowIso = new Date().toISOString();

  const synthetic: StoredPayment[] = [];
  if (Math.abs(deltaUsd) >= 0.01) {
    synthetic.push({
      id: newId(),
      calculation_id: calcId,
      business_id: businessId,
      payment_date: payDate,
      currency: "USD",
      amount: Math.abs(deltaUsd),
      reference: ref,
      evidence_reference: evidenceRef,
      is_reversal: deltaUsd < 0,
      idempotency_key: null,
      source_payment_id: null,
      is_date_inferred: false,
      created_by: meta?.userId ?? null,
      created_at: nowIso,
    });
  }
  if (Math.abs(deltaZig) >= 0.01) {
    synthetic.push({
      id: newId(),
      calculation_id: calcId,
      business_id: businessId,
      payment_date: payDate,
      currency: "ZIG",
      amount: Math.abs(deltaZig),
      reference: ref,
      evidence_reference: evidenceRef,
      is_reversal: deltaZig < 0,
      idempotency_key: null,
      source_payment_id: null,
      is_date_inferred: false,
      created_by: meta?.userId ?? null,
      created_at: nowIso,
    });
  }

  const calc = getStore().calculations.get(calcId);
  if (!calc || calc.business_id !== businessId) return null;
  calc.payments = [...(calc.payments ?? []), ...synthetic];
  for (const p of synthetic) getStore().payments.set(p.id, p);
  calc.actual_usd_paid = usd;
  calc.actual_zig_paid = zig;
  calc.payment_confirmed_at = confirmedAt;
  return { ...calc };
}

async function dbDeleteCalculation(businessId: string, calcId: string): Promise<void> {
  if (await ensurePgSchema()) {
    await pgDeleteCalculation(businessId, calcId);
  } else {
    getStore().calculations.delete(calcId);
    for (const [pId, p] of getStore().payments.entries()) {
      if (p.calculation_id === calcId) getStore().payments.delete(pId);
    }
  }
}

async function dbListAssets(businessId: string): Promise<StoredAsset[]> {
  if (await ensurePgSchema()) return pgListAssets(businessId);
  return Array.from(getStore().assets.values())
    .filter((a) => a.business_id === businessId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

async function dbInsertAsset(asset: StoredAsset): Promise<void> {
  if (await ensurePgSchema()) {
    await pgInsertAsset(asset);
  } else {
    getStore().assets.set(asset.id, asset);
  }
}

async function dbDeleteAsset(businessId: string, assetId: string): Promise<boolean> {
  if (await ensurePgSchema()) return pgDeleteAsset(businessId, assetId);
  const asset = getStore().assets.get(assetId);
  if (!asset || asset.business_id !== businessId) return false;
  getStore().assets.delete(assetId);
  return true;
}

async function dbGetMonthlyIncome(businessId: string, taxYear: number): Promise<MonthlyIncomeEntryOut[]> {
  if (await ensurePgSchema()) return pgGetMonthlyIncome(businessId, taxYear);
  return getStore().monthlyIncome.get(`${businessId}:${taxYear}`) ?? [];
}

async function dbSaveMonthlyIncome(
  businessId: string,
  taxYear: number,
  incoming: MonthlyIncomeEntry[]
): Promise<MonthlyIncomeEntryOut[]> {
  const existing = new Map<number, MonthlyIncomeEntryOut>(
    (await dbGetMonthlyIncome(businessId, taxYear)).map((e) => [e.month, e])
  );
  const now = new Date().toISOString();
  const changed: MonthlyIncomeEntryOut[] = [];
  for (const entry of incoming) {
    if (entry.month < 1 || entry.month > 12) continue;
    const prev = existing.get(entry.month);
    const updated: MonthlyIncomeEntryOut = {
      id: prev?.id ?? newId(),
      business_id: businessId,
      tax_year: taxYear,
      month: entry.month,
      usd_amount: Math.max(0, Number(entry.usd_amount) || 0),
      zig_amount: Math.max(0, Number(entry.zig_amount) || 0),
      is_estimate: Boolean(entry.is_estimate),
      updated_at: now,
    };
    existing.set(entry.month, updated);
    changed.push(updated);
  }
  const sorted = Array.from(existing.values()).sort((a, b) => a.month - b.month);
  if (await ensurePgSchema()) {
    await pgSaveMonthlyIncome(changed);
  } else {
    getStore().monthlyIncome.set(`${businessId}:${taxYear}`, sorted);
  }
  return sorted;
}

async function issueSessionResponse(
  req: NextRequest,
  user: StoredUser,
  isStudy: boolean
): Promise<NextResponse> {
  const jwtSecret = await getJwtSecret();
  const accessToken = createJwt(user.id, "access", ACCESS_TTL_SEC, jwtSecret);
  const refreshRaw = await dbIssueRefreshToken(user.id);
  const res = NextResponse.json({ access_token: accessToken, token_type: "bearer" });
  const maxAge = REFRESH_TTL_DAYS * 86400;
  if (isStudy) {
    res.cookies.set(STUDY_REFRESH_COOKIE, refreshRaw, cookieOptions(req, maxAge));
    res.cookies.set(PRESENCE_COOKIE, "study", cookieOptions(req, maxAge, "/", false));
  } else {
    clearAuthCookie(req, res, STUDY_REFRESH_COOKIE);
    res.cookies.set(REFRESH_COOKIE, refreshRaw, cookieOptions(req, maxAge));
    res.cookies.set(PRESENCE_COOKIE, "user", cookieOptions(req, maxAge, "/", false));
  }
  return res;
}

async function authenticate(req: NextRequest): Promise<StoredUser | null> {
  const auth = req.headers.get("authorization") || "";
  if (!auth.toLowerCase().startsWith("bearer ")) return null;
  const token = auth.slice(7).trim();
  const jwtSecret = await getJwtSecret();
  const userId = verifyJwt(token, "access", jwtSecret);
  if (!userId) return null;
  const user = await dbGetUserById(userId);
  if (!user || !user.isActive) return null;
  return user;
}

function validatePasswordStrength(password: string): string | null {
  if (password.length < 12) return "Password must be at least 12 characters long";
  if (!/[A-Z]/.test(password)) return "Password must contain at least one uppercase letter";
  if (!/[a-z]/.test(password)) return "Password must contain at least one lowercase letter";
  if (!/\d/.test(password)) return "Password must contain at least one digit";
  return null;
}

async function parseJson<T = Record<string, unknown>>(req: NextRequest): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}

function parseStrictNonNegativeAmount(
  val: unknown,
  fieldLabel: string
): { ok: true; value: number } | { ok: false; error: string } {
  if (val === undefined || val === null || val === "") {
    return { ok: true, value: 0 };
  }
  const n = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(n)) {
    return { ok: false, error: `${fieldLabel} must be a valid finite number` };
  }
  if (n < 0) {
    return { ok: false, error: `${fieldLabel} cannot be negative` };
  }
  return { ok: true, value: n };
}

function parseStrictExpenses(
  raw: Partial<CurrencyExpensesIn> | undefined,
  label: "USD" | "ZiG"
): { ok: true; value: CurrencyExpensesIn } | { ok: false; error: string } {
  const fields: [keyof CurrencyExpensesIn, string][] = [
    ["cost_of_sales", `${label} cost of sales`],
    ["salaries", `${label} salaries & wages`],
    ["other_expenses", `${label} other expenses`],
    ["capital_allowances", `${label} capital allowances`],
  ];
  const out = { cost_of_sales: 0, salaries: 0, other_expenses: 0, capital_allowances: 0 };
  for (const [key, title] of fields) {
    const parsed = parseStrictNonNegativeAmount(raw?.[key], title);
    if (!parsed.ok) return parsed;
    out[key] = parsed.value;
  }
  return { ok: true, value: out };
}

function parseStrictAdjustments(
  raw: Partial<CurrencyTaxAdjustmentsIn> | undefined,
  label: "USD" | "ZiG"
): { ok: true; value: CurrencyTaxAdjustmentsIn } | { ok: false; error: string } {
  const fields: [keyof CurrencyTaxAdjustmentsIn, string][] = [
    ["depreciation", `${label} depreciation`],
    ["unapproved_donations", `${label} unapproved donations`],
    ["entertainment", `${label} entertainment`],
    ["fines_penalties", `${label} fines & penalties`],
    ["recoupments", `${label} recoupments`],
    ["exempt_income", `${label} exempt income`],
    ["finance_costs", `${label} finance costs`],
    ["scrapping_allowance", `${label} scrapping allowance`],
  ];
  const out = {
    depreciation: 0,
    unapproved_donations: 0,
    entertainment: 0,
    fines_penalties: 0,
    recoupments: 0,
    exempt_income: 0,
    finance_costs: 0,
    scrapping_allowance: 0,
  };
  for (const [key, title] of fields) {
    const parsed = parseStrictNonNegativeAmount(raw?.[key], title);
    if (!parsed.ok) return parsed;
    out[key] = parsed.value;
  }
  return { ok: true, value: out };
}

function safeFileSegment(value: string): string {
  return value.replace(/[\\/:*?"<>|]/g, "").trim().replace(/\s+/g, "-") || "business";
}

async function getLatestByQuarter(
  businessId: string,
  taxYear: number
): Promise<Map<number, StoredCalculation>> {
  const all = await dbListCalculations(businessId);
  const matching = all
    .filter((c) => c.tax_year === taxYear && (c.status ?? "active") === "active")
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  const map = new Map<number, StoredCalculation>();
  for (const c of matching) {
    if (!map.has(c.quarter)) map.set(c.quarter, c);
  }
  return map;
}

async function tryProxyToBackend(
  req: NextRequest,
  segments: string[]
): Promise<NextResponse | null> {
  const explicitBackend = (process.env.BACKEND_URL || process.env.API_INTERNAL_URL || "").trim();
  const rawBase = (explicitBackend || process.env.NEXT_PUBLIC_API_URL || "").trim();
  if (!rawBase) return null;
  if (segments[0] === "plugins") return null;

  let baseUrl: URL;
  try {
    baseUrl = new URL(rawBase);
    if (baseUrl.protocol !== "http:" && baseUrl.protocol !== "https:") return null;
  } catch {
    return null;
  }

  const controlPlanePort = (process.env.CONTROL_PLANE_PORT || "").trim();
  if (
    !explicitBackend &&
    controlPlanePort &&
    (baseUrl.hostname === "localhost" || baseUrl.hostname === "127.0.0.1") &&
    (baseUrl.port || (baseUrl.protocol === "https:" ? "443" : "80")) === controlPlanePort
  ) {
    return null;
  }

  // The Phase 2 FastAPI service exposes its health response at "/", not
  // "/health". Keep the frontend health URL stable and map it at the proxy.
  const targetPath = getBackendTargetPath(segments, req.method);
  const upstreamUrl = new URL(targetPath + req.nextUrl.search, baseUrl);
  const headers = new Headers();
  const authHeader = req.headers.get("authorization");
  if (authHeader) headers.set("authorization", authHeader);
  const contentType = req.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  const cookieHeader = req.headers.get("cookie");
  if (cookieHeader) headers.set("cookie", cookieHeader);
  const forwardedFor = req.headers.get("x-forwarded-for");
  if (forwardedFor) headers.set("x-forwarded-for", forwardedFor);
  const originHeader = req.headers.get("origin");
  if (originHeader) headers.set("origin", originHeader);
  const refererHeader = req.headers.get("referer");
  if (refererHeader) headers.set("referer", refererHeader);
  const forwardedHost = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (forwardedHost) headers.set("x-forwarded-host", forwardedHost);

  const method = req.method.toUpperCase();
  if (
    method === "POST" &&
    (targetPath === "/auth/refresh" ||
      targetPath === "/auth/logout" ||
      targetPath === "/auth/study-refresh" ||
      targetPath === "/auth/study-logout") &&
    !checkSameOriginCookiePost(req)
  ) {
    return jsonError(403, "Origin check failed");
  }
  const body =
    method === "GET" || method === "HEAD" ? undefined : await req.arrayBuffer();

  try {
    const upstreamRes = await fetch(upstreamUrl.toString(), {
      method,
      headers,
      body: body && body.byteLength > 0 ? body : undefined,
      signal: AbortSignal.timeout(15000),
    });

    const outHeaders = new Headers();
    const resType = upstreamRes.headers.get("content-type");
    if (resType) outHeaders.set("content-type", resType);
    const resDisp = upstreamRes.headers.get("content-disposition");
    if (resDisp) outHeaders.set("content-disposition", resDisp);

    const secureReq = isSecureRequest(req);
    const setCookies = upstreamRes.headers.getSetCookie?.() ?? [];
    for (const sc of setCookies) {
      outHeaders.append("set-cookie", rewriteUpstreamSetCookie(sc, secureReq));
    }

    const resBuf = upstreamRes.status === 204 ? null : await upstreamRes.arrayBuffer();
    const res = new NextResponse(resBuf, { status: upstreamRes.status, headers: outHeaders });
    if ((targetPath === "/auth/study-session" || targetPath === "/auth/study-refresh") && upstreamRes.ok) {
      res.cookies.set(PRESENCE_COOKIE, "study", cookieOptions(req, REFRESH_TTL_DAYS * 86400, "/", false));
    } else if (
      (targetPath === "/auth/login" ||
        targetPath === "/auth/mfa/login" ||
        targetPath === "/auth/google" ||
        targetPath === "/auth/refresh") &&
      upstreamRes.ok
    ) {
      res.cookies.set(PRESENCE_COOKIE, "user", cookieOptions(req, REFRESH_TTL_DAYS * 86400, "/", false));
    } else if (
      targetPath === "/auth/logout" ||
      targetPath === "/auth/study-logout" ||
      ((targetPath === "/auth/refresh" || targetPath === "/auth/study-refresh") && upstreamRes.status === 401)
    ) {
      clearAuthCookie(req, res, PRESENCE_COOKIE, "/", false);
    }
    return res;
  } catch {
    return jsonError(502, "Could not reach backend API service");
  }
}

async function handleRequest(req: NextRequest, segments: string[]): Promise<NextResponse> {
  const proxied = await tryProxyToBackend(req, segments);
  if (proxied) return proxied;

  const method = req.method.toUpperCase();
  const route = "/" + segments.join("/");

  // A lightweight readiness check for the API's persistence dependency.
  // If an external FastAPI backend is configured, tryProxyToBackend handles
  // /health before this local handler is reached.
  if (route === "/health" && method === "GET") {
    const pgReady = await ensurePgSchema();
    const isProduction = process.env.NODE_ENV === "production";
    const ready = pgReady || !isProduction;
    return NextResponse.json(
      {
        status: ready ? "ok" : "unavailable",
        storage: pgReady ? "postgres" : isProduction ? "unavailable" : "memory",
        rule_version: getTaxRules(defaultTaxYear()).ruleVersion,
        supported_tax_years: getSupportedTaxYears(),
      },
      { status: ready ? 200 : 503 }
    );
  }

  // Vercel Functions are stateless and can run on different instances.
  // Their globalThis memory store and random per-instance JWT secret are
  // development fallbacks only; accepting production writes without shared
  // persistence causes intermittent 401s and silent loss of saved work.
  if (
    process.env.NODE_ENV === "production" &&
    !(await ensurePgSchema()) &&
    !isStatelessPluginRequest(segments, method)
  ) {
    return jsonError(
      503,
      "Persistent storage is unavailable. Configure DATABASE_URL for PostgreSQL or BACKEND_URL for the Phase 2 API. Production requests cannot use per-instance memory because sessions and saved data would be lost between requests."
    );
  }

  // --- Health ---
  if (route === "/" && method === "GET") {
    const pgReady = await ensurePgSchema();
    return NextResponse.json({
      status: "ok",
      storage: pgReady ? "postgres" : "memory",
      rule_version: getTaxRules(defaultTaxYear()).ruleVersion,
      supported_tax_years: getSupportedTaxYears(),
    });
  }

  // --- Auth routes ---
  if (route === "/auth/study-session" && method === "POST") {
    const existingRaw = req.cookies.get(STUDY_REFRESH_COOKIE)?.value;
    const { rec: existingRec } = await dbConsumeRefreshTokenRecord(existingRaw);
    if (existingRec) {
      const existingUser = await dbGetUserById(existingRec.userId);
      if (existingUser && existingUser.isActive && existingUser.isStudyGuest) {
        return issueSessionResponse(req, existingUser, true);
      }
    }

    const guestId = newId();
    const guest: StoredUser = {
      id: guestId,
      email: `study-${guestId.replace(/-/g, "")}@example.com`,
      hashedPassword: null,
      googleId: `twelvec-study-guest:${guestId}`,
      isActive: true,
      isVerified: true,
      isStudyGuest: true,
      mfaEnabled: false,
      mfaSecret: null,
      mfaSecretPending: null,
      mfaLastTotpStep: null,
      verificationCodeHash: null,
      verificationCodeExpiresAt: null,
      verificationAttempts: 0,
      resetCodeHash: null,
      resetCodeExpiresAt: null,
      resetAttempts: 0,
      createdAt: new Date().toISOString(),
    };
    await dbSaveUser(guest);
    return issueSessionResponse(req, guest, true);
  }

  if (route === "/auth/study-refresh" && method === "POST") {
    if (!checkSameOriginCookiePost(req)) return jsonError(403, "Origin check failed");
    const raw = req.cookies.get(STUDY_REFRESH_COOKIE)?.value;
    const { rec } = await dbConsumeRefreshTokenRecord(raw);
    if (!rec) {
      const res = jsonError(401, "Research session expired");
      clearAuthCookie(req, res, STUDY_REFRESH_COOKIE);
      clearAuthCookie(req, res, PRESENCE_COOKIE, "/", false);
      return res;
    }
    const user = await dbGetUserById(rec.userId);
    if (!user || !user.isActive || !user.isStudyGuest) {
      const res = jsonError(401, "Research session expired");
      clearAuthCookie(req, res, STUDY_REFRESH_COOKIE);
      clearAuthCookie(req, res, PRESENCE_COOKIE, "/", false);
      return res;
    }
    return issueSessionResponse(req, user, true);
  }

  if (route === "/auth/study-logout" && method === "POST") {
    if (!checkSameOriginCookiePost(req)) return jsonError(403, "Origin check failed");
    const raw = req.cookies.get(STUDY_REFRESH_COOKIE)?.value;
    const rec = await dbGetRefreshRecordByRaw(raw);
    if (rec) {
      await dbRevokeAllTokensForUser(rec.userId);
    }
    const res = new NextResponse(null, { status: 204 });
    clearAuthCookie(req, res, STUDY_REFRESH_COOKIE);
    clearAuthCookie(req, res, PRESENCE_COOKIE, "/", false);
    return res;
  }

  if (route === "/auth/register" && method === "POST") {
    const body = await parseJson<{ email?: string; password?: string }>(req);
    const email = (body?.email || "").trim();
    const limited = await enforceAuthRateLimit(req, "register", 20, 60_000, email, 10);
    if (limited) return limited;
    const password = body?.password || "";
    if (!email || !email.includes("@")) return jsonError(422, "Invalid email address");
    const pwErr = validatePasswordStrength(password);
    if (pwErr) return jsonError(422, pwErr);
    if (await dbFindUserByEmail(email)) return jsonError(400, "Email already registered");

    const code = generateOtp6();
    const jwtSecret = await getJwtSecret();
    const hasEmailProvider = Boolean(process.env.BREVO_API_KEY);
    const user: StoredUser = {
      id: newId(),
      email,
      hashedPassword: hashPassword(password),
      googleId: null,
      isActive: true,
      isVerified: !hasEmailProvider,
      isStudyGuest: false,
      mfaEnabled: false,
      mfaSecret: null,
      mfaSecretPending: null,
      mfaLastTotpStep: null,
      verificationCodeHash: hmacOtpHex(code, jwtSecret),
      verificationCodeExpiresAt: Date.now() + CODE_EXPIRE_MS,
      verificationAttempts: 0,
      resetCodeHash: null,
      resetCodeExpiresAt: null,
      resetAttempts: 0,
      createdAt: new Date().toISOString(),
    };
    await dbSaveUser(user);
    const emailResult = await sendCodeEmail(
      user.email,
      `${code} is your Twelve C verification code`,
      `<p>Your verification code is <strong>${code}</strong>.</p>`,
      "verification"
    );
    if (!emailResult.ok) {
      await dbDeleteUserCascade(user.id);
      return jsonError(503, "Verification email service is temporarily unavailable. Please try again shortly.");
    }
    return NextResponse.json(toUserOut(user), { status: 201 });
  }

  if (route === "/auth/verify-email" && method === "POST") {
    const genericError = "That code is incorrect or has expired. Request a new one and try again.";
    const body = await parseJson<{ email?: string; code?: string }>(req);
    const limited = await enforceAuthRateLimit(req, "verify-email", 15, 60_000, body?.email, 10);
    if (limited) return limited;
    const user = await dbFindUserByEmail(body?.email || "");
    const code = (body?.code || "").trim();

    if (!user) return jsonError(400, genericError);
    if (user.isVerified && !process.env.BREVO_API_KEY) {
      return NextResponse.json({ message: "Email verified. You can log in now." });
    }
    if (user.isVerified || !user.verificationCodeHash || !user.verificationCodeExpiresAt) {
      return jsonError(400, genericError);
    }
    if (user.verificationCodeExpiresAt < Date.now()) return jsonError(400, genericError);
    if (user.verificationAttempts >= 5) {
      return jsonError(429, "Too many incorrect attempts. Request a new code and try again.");
    }
    const jwtSecret = await getJwtSecret();
    if (!verifyOtpHmac(code, user.verificationCodeHash, jwtSecret)) {
      user.verificationAttempts += 1;
      await dbSaveUser(user);
      return jsonError(400, genericError);
    }
    user.isVerified = true;
    user.verificationCodeHash = null;
    user.verificationCodeExpiresAt = null;
    user.verificationAttempts = 0;
    await dbSaveUser(user);
    return NextResponse.json({ message: "Email verified. You can log in now." });
  }

  if (route === "/auth/resend-verification" && method === "POST") {
    const body = await parseJson<{ email?: string }>(req);
    const limited = await enforceAuthRateLimit(req, "resend-verification", 12, 60_000, body?.email, 6);
    if (limited) return limited;
    const user = await dbFindUserByEmail(body?.email || "");
    if (user && !user.isVerified) {
      const code = generateOtp6();
      const jwtSecret = await getJwtSecret();
      user.verificationCodeHash = hmacOtpHex(code, jwtSecret);
      user.verificationCodeExpiresAt = Date.now() + CODE_EXPIRE_MS;
      user.verificationAttempts = 0;
      await dbSaveUser(user);
      const emailResult = await sendCodeEmail(
        user.email,
        `${code} is your Twelve C verification code`,
        `<p>Your verification code is <strong>${code}</strong>.</p>`,
        "verification"
      );
      if (!emailResult.ok) {
        return jsonError(503, "Verification email service is temporarily unavailable. Please try again shortly.");
      }
    }
    return NextResponse.json({
      message: "If that account exists and isn't verified yet, a new code is on its way.",
    });
  }

  if (route === "/auth/forgot-password" && method === "POST") {
    const body = await parseJson<{ email?: string }>(req);
    const limited = await enforceAuthRateLimit(req, "forgot-password", 12, 60_000, body?.email, 6);
    if (limited) return limited;
    const user = await dbFindUserByEmail(body?.email || "");
    if (user && user.hashedPassword !== null) {
      const code = generateOtp6();
      const jwtSecret = await getJwtSecret();
      user.resetCodeHash = hmacOtpHex(code, jwtSecret);
      user.resetCodeExpiresAt = Date.now() + CODE_EXPIRE_MS;
      user.resetAttempts = 0;
      await dbSaveUser(user);
      const emailResult = await sendCodeEmail(
        user.email,
        `${code} is your Twelve C password reset code`,
        `<p>Your password reset code is <strong>${code}</strong>.</p>`,
        "password reset"
      );
      if (!emailResult.ok) {
        return jsonError(503, "Password reset email service is temporarily unavailable. Please try again shortly.");
      }
    }
    return NextResponse.json({ message: "If that account exists, a password reset code is on its way." });
  }

  if (route === "/auth/reset-password" && method === "POST") {
    const genericError = "That code is incorrect or has expired. Request a new one and try again.";
    const body = await parseJson<{ email?: string; code?: string; new_password?: string }>(req);
    const limited = await enforceAuthRateLimit(req, "reset-password", 15, 60_000, body?.email, 10);
    if (limited) return limited;
    const user = await dbFindUserByEmail(body?.email || "");
    const code = (body?.code || "").trim();
    const newPassword = body?.new_password || "";

    const pwErr = validatePasswordStrength(newPassword);
    if (pwErr) return jsonError(422, pwErr);
    if (!user || user.hashedPassword === null || !user.resetCodeHash || !user.resetCodeExpiresAt) {
      return jsonError(400, genericError);
    }
    if (user.resetCodeExpiresAt < Date.now()) return jsonError(400, genericError);
    if (user.resetAttempts >= 5) {
      return jsonError(429, "Too many incorrect attempts. Request a new code and try again.");
    }
    const jwtSecret = await getJwtSecret();
    if (!verifyOtpHmac(code, user.resetCodeHash, jwtSecret)) {
      user.resetAttempts += 1;
      await dbSaveUser(user);
      return jsonError(400, genericError);
    }
    user.hashedPassword = hashPassword(newPassword);
    user.resetCodeHash = null;
    user.resetCodeExpiresAt = null;
    user.resetAttempts = 0;
    await dbSaveUser(user);
    await dbRevokeAllTokensForUser(user.id);
    return NextResponse.json({ message: "Password reset. You can log in with your new password now." });
  }

  if (route === "/auth/login" && method === "POST") {
    const body = await parseJson<{ email?: string; password?: string }>(req);
    const limited = await enforceAuthRateLimit(req, "login", 30, 60_000, body?.email, 12);
    if (limited) return limited;
    const user = await dbFindUserByEmail(body?.email || "");
    if (!user || !user.hashedPassword || !verifyPassword(body?.password || "", user.hashedPassword)) {
      return jsonError(401, "Incorrect email or password");
    }
    if (!user.isVerified) {
      return jsonError(403, "Please verify your email before logging in");
    }
    if (user.mfaEnabled) {
      const mfaPendingToken = createJwt(user.id, "mfa_pending", 300, await getJwtSecret());
      return NextResponse.json({ mfa_required: true, mfa_pending_token: mfaPendingToken });
    }
    return issueSessionResponse(req, user, false);
  }

  if (route === "/auth/mfa/login" && method === "POST") {
    const limited = await enforceAuthRateLimit(req, "mfa-login", 15, 60_000);
    if (limited) return limited;
    const body = await parseJson<{ mfa_pending_token?: string; totp_code?: string }>(req);
    const jwtSecret = await getJwtSecret();
    const claims = verifyJwtClaims(body?.mfa_pending_token || "", "mfa_pending", jwtSecret);
    if (!claims) return jsonError(401, "That code has expired, please log in again");
    const user = await dbGetUserById(claims.sub);
    if (!user || !user.mfaEnabled || !user.mfaSecret) {
      return jsonError(401, "That code has expired, please log in again");
    }

    const pgReady = await ensurePgSchema();
    if (claims.jti) {
      if (pgReady) {
        const claimed = await pgConsumeMfaChallenge(
          claims.jti,
          user.id,
          (claims.exp ?? Math.floor(Date.now() / 1000) + 300) * 1000
        );
        if (!claimed) return jsonError(401, "That code has expired, please log in again");
      } else {
        const memChallenges = getStore().consumedMfaChallenges;
        if (memChallenges.has(claims.jti)) {
          return jsonError(401, "That code has expired, please log in again");
        }
        memChallenges.add(claims.jti);
      }
    }

    const rawSecret = decryptMfaSecret(user.mfaSecret, jwtSecret);
    const matchedStep = verifyTotpCodeWithStep(
      rawSecret,
      body?.totp_code || "",
      user.mfaLastTotpStep ?? null
    );
    if (matchedStep === null) {
      return jsonError(401, "Invalid authentication code");
    }

    if (pgReady) {
      const recorded = await pgRecordMfaTotpStep(user.id, matchedStep);
      if (!recorded) return jsonError(401, "Invalid authentication code");
    } else {
      if (user.mfaLastTotpStep !== null && user.mfaLastTotpStep !== undefined && matchedStep <= user.mfaLastTotpStep) {
        return jsonError(401, "Invalid authentication code");
      }
      user.mfaLastTotpStep = matchedStep;
      await dbSaveUser(user);
    }

    return issueSessionResponse(req, user, false);
  }

  if (route === "/auth/refresh" && method === "POST") {
    if (!checkSameOriginCookiePost(req)) return jsonError(403, "Origin check failed");
    const raw = req.cookies.get(REFRESH_COOKIE)?.value;
    const { rec } = await dbConsumeRefreshTokenRecord(raw);
    if (!rec) {
      const res = jsonError(401, "Session expired, please log in again");
      clearAuthCookie(req, res, REFRESH_COOKIE);
      clearAuthCookie(req, res, PRESENCE_COOKIE, "/", false);
      return res;
    }
    const user = await dbGetUserById(rec.userId);
    if (!user || !user.isActive) {
      const res = jsonError(401, "Session expired, please log in again");
      clearAuthCookie(req, res, REFRESH_COOKIE);
      clearAuthCookie(req, res, PRESENCE_COOKIE, "/", false);
      return res;
    }
    return issueSessionResponse(req, user, false);
  }

  if (route === "/auth/logout" && method === "POST") {
    if (!checkSameOriginCookiePost(req)) return jsonError(403, "Origin check failed");
    const raw = req.cookies.get(REFRESH_COOKIE)?.value;
    const rec = await dbGetRefreshRecordByRaw(raw);
    if (rec) await dbHardRevokeRefreshToken(rec);
    const res = new NextResponse(null, { status: 204 });
    clearAuthCookie(req, res, REFRESH_COOKIE);
    clearAuthCookie(req, res, PRESENCE_COOKIE, "/", false);
    return res;
  }

  if (route === "/auth/google" && method === "POST") {
    const clientId = process.env.GOOGLE_CLIENT_ID || process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
    if (!clientId) {
      return jsonError(503, "Google Sign-In is not configured on the server");
    }
    const body = await parseJson<{ id_token?: string }>(req);
    const idToken = body?.id_token || "";
    if (!idToken) return jsonError(401, "Invalid Google credential");

    try {
      const verifyRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
        { signal: AbortSignal.timeout(8000) }
      );
      if (!verifyRes.ok) return jsonError(401, "Invalid or expired Google credential");
      const claims = (await verifyRes.json()) as {
        aud?: string;
        sub?: string;
        email?: string;
        email_verified?: string | boolean;
      };
      if (claims.aud !== clientId || !claims.sub || !claims.email) {
        return jsonError(401, "Invalid Google credential");
      }
      if (claims.email_verified !== true && claims.email_verified !== "true") {
        return jsonError(400, "Google did not provide a verified email");
      }
      let user = (await dbFindUserByGoogleId(claims.sub)) || (await dbFindUserByEmail(claims.email));
      if (!user) {
        user = {
          id: newId(),
          email: claims.email,
          hashedPassword: null,
          googleId: claims.sub,
          isActive: true,
          isVerified: true,
          isStudyGuest: false,
          mfaEnabled: false,
          mfaSecret: null,
          mfaSecretPending: null,
          mfaLastTotpStep: null,
          verificationCodeHash: null,
          verificationCodeExpiresAt: null,
          verificationAttempts: 0,
          resetCodeHash: null,
          resetCodeExpiresAt: null,
          resetAttempts: 0,
          createdAt: new Date().toISOString(),
        };
        await dbSaveUser(user);
      } else if (!user.googleId) {
        user.googleId = claims.sub;
        user.isVerified = true;
        await dbSaveUser(user);
      }
      if (user.mfaEnabled) {
        const mfaPendingToken = createJwt(user.id, "mfa_pending", 300, await getJwtSecret());
        return NextResponse.json({ mfa_required: true, mfa_pending_token: mfaPendingToken });
      }
      return issueSessionResponse(req, user, false);
    } catch {
      return jsonError(401, "Invalid or expired Google credential");
    }
  }

  // --- Platform Connector Plugins (supports both local and federated FastAPI users) ---
  if (segments[0] === "plugins") {
    let pluginUserId: string | null = null;
    let pluginEmail: string | null = null;
    let pluginIsStudyGuest = false;

    const localUser = await authenticate(req);
    if (localUser) {
      pluginUserId = localUser.id;
      pluginEmail = localUser.email;
      pluginIsStudyGuest = localUser.isStudyGuest;
    } else {
      const explicitBackend = (process.env.BACKEND_URL || process.env.API_INTERNAL_URL || "").trim();
      const rawBase = (explicitBackend || process.env.NEXT_PUBLIC_API_URL || "").trim();
      const authHeader = req.headers.get("authorization") || "";
      if (rawBase && authHeader.toLowerCase().startsWith("bearer ")) {
        try {
          const meUrl = new URL("/auth/me", rawBase);
          const meRes = await fetch(meUrl.toString(), {
            headers: { Authorization: authHeader, Accept: "application/json" },
            signal: AbortSignal.timeout(8000),
          });
          if (meRes.ok) {
            const meData = (await meRes.json()) as {
              id?: string;
              email?: string;
              is_active?: boolean;
              is_study_guest?: boolean;
            };
            if (meData.id && meData.is_active !== false) {
              pluginUserId = String(meData.id);
              pluginEmail = meData.email ? String(meData.email) : null;
              pluginIsStudyGuest = Boolean(meData.is_study_guest);
            }
          }
        } catch {
          // Fall through to 401 below.
        }
      }
    }

    if (!pluginUserId) return jsonError(401, "Not authenticated");

    if (route === "/plugins" && method === "GET") {
      return NextResponse.json(await listPluginsForUser(pluginUserId));
    }

    const provider = segments[1];
    if (!provider || !isValidPluginId(provider)) {
      return jsonError(404, "Unknown plugin provider");
    }

    if (pluginIsStudyGuest && provider !== "tinyfish") {
      return jsonError(403, "Infrastructure connectors require a registered account.");
    }

    if (segments.length === 2 && method === "PATCH") {
      const body = await parseJson<PluginLinkUpdate>(req);
      if (!body) return jsonError(400, "Invalid JSON body");
      try {
        const updated = await updatePluginForUser(pluginUserId, provider, body);
        return NextResponse.json(updated);
      } catch (err) {
        return jsonError(422, err instanceof Error ? err.message : "Invalid plugin configuration");
      }
    }

    if (segments.length === 3 && segments[2] === "sync" && method === "POST") {
      const updated = await syncPluginForUser(pluginUserId, provider);
      return NextResponse.json(updated);
    }

    if (segments.length === 3 && provider === "render" && segments[2] === "deploy" && method === "POST") {
      if (!isRenderDeployAuthorized(pluginEmail)) {
        return jsonError(403, "Only authorized administrators may trigger production Render deployments.");
      }
      try {
        const updated = await triggerRenderDeployForUser(pluginUserId);
        return NextResponse.json(updated);
      } catch (err) {
        return jsonError(400, err instanceof Error ? err.message : "Failed to trigger deploy");
      }
    }

    if (segments.length === 3 && provider === "tinyfish" && segments[2] === "run" && method === "POST") {
      const body = await parseJson<{ url?: string; goal?: string }>(req);
      if (!body) return jsonError(400, "Invalid JSON body");
      try {
        const updated = await runTinyFishForUser(pluginUserId, body.url || "", body.goal || "");
        return NextResponse.json(updated);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "TinyFish automation failed";
        return jsonError(msg.includes("quota exceeded") ? 429 : 400, msg);
      }
    }

    return jsonError(404, "Not found");
  }

  // --- Authenticated endpoints below ---
  const user = await authenticate(req);
  if (!user) return jsonError(401, "Not authenticated");

  if (route === "/auth/me" && method === "GET") {
    return NextResponse.json(toUserOut(user));
  }

  if (route === "/auth/me" && method === "DELETE") {
    if (user.isStudyGuest) {
      return jsonError(403, "Account security settings are not available in a research session");
    }
    const body = await parseJson<{ password?: string; totp_code?: string }>(req);
    if (user.hashedPassword !== null) {
      if (!body?.password || !verifyPassword(body.password, user.hashedPassword)) {
        return jsonError(401, "Incorrect password");
      }
    }
    if (user.mfaEnabled && user.mfaSecret) {
      const jwtSecret = await getJwtSecret();
      const rawSecret = decryptMfaSecret(user.mfaSecret, jwtSecret);
      const matchedStep = verifyTotpCodeWithStep(
        rawSecret,
        body?.totp_code || "",
        user.mfaLastTotpStep ?? null
      );
      if (matchedStep === null) {
        return jsonError(401, "Invalid authentication code");
      }
    }
    await dbDeleteUserCascade(user.id);
    const res = new NextResponse(null, { status: 204 });
    clearAuthCookie(req, res, REFRESH_COOKIE);
    clearAuthCookie(req, res, PRESENCE_COOKIE, "/", false);
    return res;
  }

  if (route === "/auth/mfa/setup" && method === "POST") {
    if (user.isStudyGuest) {
      return jsonError(403, "Account security settings are not available in a research session");
    }
    const jwtSecret = await getJwtSecret();
    const secret = generateTotpSecret();
    user.mfaSecretPending = encryptMfaSecret(secret, jwtSecret);
    await dbSaveUser(user);
    const uri = getProvisioningUri(secret, user.email);
    return NextResponse.json({
      provisioning_uri: uri,
      qr_code_data_uri: generateQrCodeDataUri(uri),
      secret,
    });
  }

  if (route === "/auth/mfa/verify" && method === "POST") {
    if (user.isStudyGuest) {
      return jsonError(403, "Account security settings are not available in a research session");
    }
    if (!user.mfaSecretPending) return jsonError(400, "Start MFA setup first");
    const body = await parseJson<{ totp_code?: string }>(req);
    const jwtSecret = await getJwtSecret();
    const rawPending = decryptMfaSecret(user.mfaSecretPending, jwtSecret);
    const matchedStep = verifyTotpCodeWithStep(rawPending, body?.totp_code || "");
    if (matchedStep === null) {
      return jsonError(401, "Invalid authentication code");
    }
    user.mfaSecret = encryptMfaSecret(rawPending, jwtSecret);
    user.mfaSecretPending = null;
    user.mfaEnabled = true;
    user.mfaLastTotpStep = null;
    await dbSaveUser(user);
    return NextResponse.json({ mfa_enabled: true });
  }

  if (route === "/auth/mfa/disable" && method === "POST") {
    if (user.isStudyGuest) {
      return jsonError(403, "Account security settings are not available in a research session");
    }
    if (!user.mfaEnabled || !user.mfaSecret) return jsonError(400, "MFA is not enabled");
    const body = await parseJson<{ totp_code?: string }>(req);
    const jwtSecret = await getJwtSecret();
    const rawSecret = decryptMfaSecret(user.mfaSecret, jwtSecret);
    const matchedStep = verifyTotpCodeWithStep(
      rawSecret,
      body?.totp_code || "",
      user.mfaLastTotpStep ?? null
    );
    if (matchedStep === null) {
      return jsonError(401, "Invalid authentication code");
    }
    user.mfaEnabled = false;
    user.mfaSecret = null;
    user.mfaLastTotpStep = matchedStep;
    await dbSaveUser(user);
    return NextResponse.json({ mfa_enabled: false });
  }

  // --- Businesses ---
  if (route === "/businesses" && method === "GET") {
    return NextResponse.json(await dbListBusinesses(user.id));
  }

  if (route === "/businesses" && method === "POST") {
    const body = await parseJson<Partial<StoredBusiness>>(req);
    const name = (body?.name || "").trim();
    if (!name) return jsonError(422, "Business name is required");
    const rate = Number(body?.default_exchange_rate ?? 26.8);
    const aidsRate = Number(body?.default_aids_levy_rate ?? 0.03);
    if (!Number.isFinite(rate) || !(rate > 0)) return jsonError(422, "Exchange rate must be greater than zero");
    if (!Number.isFinite(aidsRate) || aidsRate < 0 || aidsRate > 1) return jsonError(422, "AIDS levy rate must be between 0 and 1");

    const taxpayerCategory = (body?.taxpayer_category ?? "company_or_trust") as TaxpayerCategory;
    const specialQpdCase = (body?.special_qpd_case ?? "standard") as SpecialQpdCase;
    const registeredWithZimra = body?.registered_with_zimra ?? true;
    const notice58TradeType = typeof body?.notice58_trade_type === "string" && body.notice58_trade_type.trim()
      ? body.notice58_trade_type.trim()
      : null;
    const yearsInOperation = body?.years_in_operation !== undefined && body?.years_in_operation !== null
      ? Number(body.years_in_operation)
      : null;
    const manufacturingExportPercent = body?.manufacturing_export_percent !== undefined && body?.manufacturing_export_percent !== null
      ? Number(body.manufacturing_export_percent)
      : null;

    let resolvedDefaultTaxRate = Number(body?.default_tax_rate ?? 0.25);
    const profileTaxYear = defaultTaxYear();
    try {
      validateTaxpayerProfile(
        profileTaxYear,
        taxpayerCategory,
        specialQpdCase,
        registeredWithZimra,
        notice58TradeType,
        yearsInOperation,
        manufacturingExportPercent
      );
      if (getNotice58FixedQpdAmount(profileTaxYear, specialQpdCase, registeredWithZimra, notice58TradeType) !== null) {
        resolvedDefaultTaxRate = 0.25;
      } else {
        resolvedDefaultTaxRate = resolveTaxpayerTaxRate(
          profileTaxYear,
          taxpayerCategory,
          yearsInOperation,
          manufacturingExportPercent,
          specialQpdCase,
          registeredWithZimra,
          notice58TradeType
        );
      }
    } catch (err) {
      return jsonError(422, err instanceof Error ? err.message : "Invalid taxpayer profile");
    }

    const { sanitizeMetaValue } = await import("@/lib/workingPaperMeta");
    const rawBiz = (body ?? {}) as Record<string, unknown>;
    const now = new Date().toISOString();
    const business: StoredBusiness = {
      id: newId(),
      userId: user.id,
      name,
      default_exchange_rate: rate,
      default_tax_rate: resolvedDefaultTaxRate,
      default_aids_levy_rate: aidsRate,
      taxpayer_category: taxpayerCategory,
      special_qpd_case: specialQpdCase,
      registered_with_zimra: registeredWithZimra,
      notice58_trade_type: notice58TradeType,
      years_in_operation: yearsInOperation,
      manufacturing_export_percent: manufacturingExportPercent,
      wp_firm_name: sanitizeMetaValue(rawBiz.wp_firm_name, 120) || null,
      wp_tin_number: sanitizeMetaValue(rawBiz.wp_tin_number, 60) || null,
      wp_client_ref: sanitizeMetaValue(rawBiz.wp_client_ref, 60) || null,
      wp_prepared_by: sanitizeMetaValue(rawBiz.wp_prepared_by, 120) || null,
      wp_reviewed_by: sanitizeMetaValue(rawBiz.wp_reviewed_by, 120) || null,
      created_at: now,
      updated_at: now,
    };
    await dbSaveBusiness(business);
    return NextResponse.json(business, { status: 201 });
  }

  if (segments[0] === "businesses" && segments[1]) {
    const businessId = segments[1];
    const business = await dbGetOwnedBusiness(user.id, businessId);
    if (!business) return jsonError(404, "Business not found");

    if (segments.length === 2) {
      if (method === "GET") return NextResponse.json(business);
      if (method === "PATCH") {
        const body = await parseJson<Partial<StoredBusiness>>(req);
        if (body?.name !== undefined) {
          const trimmed = body.name.trim();
          if (!trimmed) return jsonError(422, "Business name cannot be empty");
          business.name = trimmed;
        }
        if (body?.default_exchange_rate !== undefined) {
          const r = Number(body.default_exchange_rate);
          if (!Number.isFinite(r) || !(r > 0)) return jsonError(422, "Exchange rate must be greater than zero");
          business.default_exchange_rate = r;
        }
        if (body?.default_tax_rate !== undefined) {
          const tr = Number(body.default_tax_rate);
          if (!Number.isFinite(tr) || tr < 0 || tr > 1) return jsonError(422, "Tax rate must be between 0 and 1");
          business.default_tax_rate = tr;
        }
        if (body?.default_aids_levy_rate !== undefined) {
          const al = Number(body.default_aids_levy_rate);
          if (!Number.isFinite(al) || al < 0 || al > 1) return jsonError(422, "AIDS levy rate must be between 0 and 1");
          business.default_aids_levy_rate = al;
        }
        if (body?.taxpayer_category !== undefined) {
          business.taxpayer_category = body.taxpayer_category;
        }
        if (body?.special_qpd_case !== undefined) {
          business.special_qpd_case = body.special_qpd_case;
        }
        if (body?.registered_with_zimra !== undefined) {
          business.registered_with_zimra = Boolean(body.registered_with_zimra);
        }
        if (body?.notice58_trade_type !== undefined) {
          business.notice58_trade_type =
            typeof body.notice58_trade_type === "string" && body.notice58_trade_type.trim()
              ? body.notice58_trade_type.trim()
              : null;
        }
        if (body?.years_in_operation !== undefined) {
          business.years_in_operation =
            body.years_in_operation !== null ? Number(body.years_in_operation) : null;
        }
        if (body?.manufacturing_export_percent !== undefined) {
          business.manufacturing_export_percent =
            body.manufacturing_export_percent !== null ? Number(body.manufacturing_export_percent) : null;
        }
        const { sanitizeMetaValue } = await import("@/lib/workingPaperMeta");
        if (body?.wp_firm_name !== undefined) {
          business.wp_firm_name = body.wp_firm_name ? sanitizeMetaValue(body.wp_firm_name, 120) || null : null;
        }
        if (body?.wp_tin_number !== undefined) {
          business.wp_tin_number = body.wp_tin_number ? sanitizeMetaValue(body.wp_tin_number, 60) || null : null;
        }
        if (body?.wp_client_ref !== undefined) {
          business.wp_client_ref = body.wp_client_ref ? sanitizeMetaValue(body.wp_client_ref, 60) || null : null;
        }
        if (body?.wp_prepared_by !== undefined) {
          business.wp_prepared_by = body.wp_prepared_by ? sanitizeMetaValue(body.wp_prepared_by, 120) || null : null;
        }
        if (body?.wp_reviewed_by !== undefined) {
          business.wp_reviewed_by = body.wp_reviewed_by ? sanitizeMetaValue(body.wp_reviewed_by, 120) || null : null;
        }

        const profileTaxYear = defaultTaxYear();
        try {
          validateTaxpayerProfile(
            profileTaxYear,
            business.taxpayer_category,
            business.special_qpd_case,
            business.registered_with_zimra,
            business.notice58_trade_type,
            business.years_in_operation,
            business.manufacturing_export_percent
          );
          if (
            getNotice58FixedQpdAmount(
              profileTaxYear,
              business.special_qpd_case,
              business.registered_with_zimra,
              business.notice58_trade_type
            ) !== null
          ) {
            business.default_tax_rate = 0.25;
          } else {
            business.default_tax_rate = resolveTaxpayerTaxRate(
              profileTaxYear,
              business.taxpayer_category,
              business.years_in_operation,
              business.manufacturing_export_percent,
              business.special_qpd_case,
              business.registered_with_zimra,
              business.notice58_trade_type
            );
          }
        } catch (err) {
          return jsonError(422, err instanceof Error ? err.message : "Invalid taxpayer profile");
        }

        business.updated_at = new Date().toISOString();
        await dbSaveBusiness(business);
        return NextResponse.json(business);
      }
      if (method === "DELETE") {
        await dbDeleteBusinessCascade(user.id, businessId);
        return new NextResponse(null, { status: 204 });
      }
    }

    // --- QPD Calculations ---
    if (segments[2] === "qpd-calculations") {
      if (segments.length === 3 && method === "GET") {
        const sp = req.nextUrl.searchParams;
        const rawStatus = sp.get("status")?.trim();
        let statusFilter: CalculationStatus | "all" | undefined;
        if (rawStatus !== undefined && rawStatus !== "") {
          if (
            rawStatus !== "active" &&
            rawStatus !== "superseded" &&
            rawStatus !== "voided" &&
            rawStatus !== "all"
          ) {
            return jsonError(422, "Invalid status filter; expected active, superseded, voided, or all.");
          }
          statusFilter = rawStatus;
        }
        const rawTaxYear = sp.get("tax_year")?.trim();
        let taxYearFilter: number | undefined;
        if (rawTaxYear !== undefined && rawTaxYear !== "") {
          const parsedYear = Number(rawTaxYear);
          if (!Number.isInteger(parsedYear) || parsedYear < 2000 || parsedYear > 2100) {
            return jsonError(422, "tax_year filter must be a valid integer between 2000 and 2100.");
          }
          taxYearFilter = parsedYear;
        }
        const rawLimit = sp.get("limit")?.trim();
        let limitFilter: number | undefined;
        if (rawLimit !== undefined && rawLimit !== "") {
          const parsedLimit = Number(rawLimit);
          if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 500) {
            return jsonError(422, "limit must be an integer between 1 and 500.");
          }
          limitFilter = parsedLimit;
        }
        const rawOffset = sp.get("offset")?.trim();
        let offsetFilter: number | undefined;
        if (rawOffset !== undefined && rawOffset !== "") {
          const parsedOffset = Number(rawOffset);
          if (!Number.isInteger(parsedOffset) || parsedOffset < 0) {
            return jsonError(422, "offset must be a non-negative integer.");
          }
          offsetFilter = parsedOffset;
        }
        return NextResponse.json(
          await dbListCalculations(businessId, {
            status: statusFilter,
            taxYear: taxYearFilter,
            limit: limitFilter,
            offset: offsetFilter,
          })
        );
      }

      if (segments.length === 3 && method === "POST") {
        const body = await parseJson<Record<string, unknown>>(req);
        if (!body) return jsonError(400, "Invalid JSON body");
        const taxYear = body.tax_year !== undefined && body.tax_year !== null
          ? Number(body.tax_year)
          : defaultTaxYear();
        if (!Number.isInteger(taxYear)) {
          return jsonError(422, "Tax year must be a whole number");
        }
        let taxRules;
        try {
          taxRules = getTaxRules(taxYear);
        } catch {
          return jsonError(
            422,
            "Tax year must be a whole number between 2000 and 2100."
          );
        }
        const quarter = Number(body.quarter ?? 1);
        if (!Number.isInteger(quarter) || quarter < 1 || quarter > 4) {
          return jsonError(422, "Quarter must be 1, 2, 3, or 4");
        }
        const quarterLabel = String(body.quarter_label || `QPD${quarter}`).trim() || `QPD${quarter}`;
        const usdSales = Number(body.usd_sales ?? 0);
        const zigSales = Number(body.zig_sales ?? 0);
        if (!Number.isFinite(usdSales) || !Number.isFinite(zigSales) || usdSales < 0 || zigSales < 0) {
          return jsonError(422, "Sales figures must be non-negative finite numbers");
        }
        const isNotice58Business = business.special_qpd_case === "notice58_unregistered_trade";
        const hasExplicitRate =
          body.exchange_rate !== undefined &&
          body.exchange_rate !== null &&
          String(body.exchange_rate).trim() !== "";
        let exchangeRate = hasExplicitRate ? Number(body.exchange_rate) : NaN;
        if (!hasExplicitRate && isNotice58Business) {
          exchangeRate =
            Number.isFinite(business.default_exchange_rate) && business.default_exchange_rate > 0
              ? business.default_exchange_rate
              : 26.8;
        }
        if (!Number.isFinite(exchangeRate) || !(exchangeRate > 0)) {
          return jsonError(422, "Enter the quarterly average auction exchange rate for this QPD.");
        }
        // Rates are never supplied by the browser. Resolve from the saved
        // business's taxpayer classification + tax-year rules (or fixed
        // quarterly amount under Notice 58).
        let taxRate: number;
        try {
          const fixedQpd = getNotice58FixedQpdAmount(
            taxYear,
            business.special_qpd_case,
            business.registered_with_zimra,
            business.notice58_trade_type
          );
          taxRate =
            fixedQpd !== null
              ? taxRules.corporateTaxRate
              : resolveTaxpayerTaxRate(
                  taxYear,
                  business.taxpayer_category,
                  business.years_in_operation,
                  business.manufacturing_export_percent,
                  business.special_qpd_case,
                  business.registered_with_zimra,
                  business.notice58_trade_type
                );
        } catch (err) {
          return jsonError(422, err instanceof Error ? err.message : "Invalid taxpayer profile");
        }
        const aidsLevyRate = taxRules.aidsLevyRate;

        let prevUsd = 0;
        let prevZig = 0;
        const existingCalcs = await dbListCalculations(businessId);
        const latestPriorByQuarter = new Map<number, StoredCalculation>();
        for (const c of existingCalcs) {
          if (c.tax_year !== taxYear || c.quarter >= quarter || (c.status ?? "active") !== "active") continue;
          const current = latestPriorByQuarter.get(c.quarter);
          if (!current || Date.parse(c.created_at) > Date.parse(current.created_at)) {
            latestPriorByQuarter.set(c.quarter, c);
          }
        }
        for (const c of latestPriorByQuarter.values()) {
          if (c.payment_confirmed_at !== null) {
            prevUsd += c.actual_usd_paid ?? 0;
            prevZig += c.actual_zig_paid ?? 0;
          }
        }
        if (body.previous_qpds_paid_usd !== null && body.previous_qpds_paid_usd !== undefined) {
          const parsedPrevUsd = Number(body.previous_qpds_paid_usd);
          if (!Number.isFinite(parsedPrevUsd) || parsedPrevUsd < 0) {
            return jsonError(422, "Previous QPDs paid (USD) must be a non-negative finite number");
          }
          prevUsd = parsedPrevUsd;
        }
        if (body.previous_qpds_paid_zig !== null && body.previous_qpds_paid_zig !== undefined) {
          const parsedPrevZig = Number(body.previous_qpds_paid_zig);
          if (!Number.isFinite(parsedPrevZig) || parsedPrevZig < 0) {
            return jsonError(422, "Previous QPDs paid (ZiG) must be a non-negative finite number");
          }
          prevZig = parsedPrevZig;
        }

        const usdExpParsed = parseStrictExpenses(
          body.usd_expenses as Partial<CurrencyExpensesIn>,
          "USD"
        );
        if (!usdExpParsed.ok) return jsonError(422, usdExpParsed.error);
        const zigExpParsed = parseStrictExpenses(
          body.zig_expenses as Partial<CurrencyExpensesIn>,
          "ZiG"
        );
        if (!zigExpParsed.ok) return jsonError(422, zigExpParsed.error);
        const usdAdjParsed = parseStrictAdjustments(
          body.usd_adjustments as Partial<CurrencyTaxAdjustmentsIn>,
          "USD"
        );
        if (!usdAdjParsed.ok) return jsonError(422, usdAdjParsed.error);
        const zigAdjParsed = parseStrictAdjustments(
          body.zig_adjustments as Partial<CurrencyTaxAdjustmentsIn>,
          "ZiG"
        );
        if (!zigAdjParsed.ok) return jsonError(422, zigAdjParsed.error);

        const assessedLossUsd = parseStrictNonNegativeAmount(body.assessed_loss_usd, "Assessed loss (USD)");
        if (!assessedLossUsd.ok) return jsonError(422, assessedLossUsd.error);
        const assessedLossZig = parseStrictNonNegativeAmount(body.assessed_loss_zig, "Assessed loss (ZiG)");
        if (!assessedLossZig.ok) return jsonError(422, assessedLossZig.error);

        const otherCreditsUsd = parseStrictNonNegativeAmount(body.other_tax_credits_usd, "Other tax credits (USD)");
        if (!otherCreditsUsd.ok) return jsonError(422, otherCreditsUsd.error);
        const otherCreditsZig = parseStrictNonNegativeAmount(body.other_tax_credits_zig, "Other tax credits (ZiG)");
        if (!otherCreditsZig.ok) return jsonError(422, otherCreditsZig.error);

        const whtLegacyUsd = parseStrictNonNegativeAmount(body.withholding_credits_usd, "Withholding tax (USD)");
        if (!whtLegacyUsd.ok) return jsonError(422, whtLegacyUsd.error);
        const whtLegacyZig = parseStrictNonNegativeAmount(body.withholding_credits_zig, "Withholding tax (ZiG)");
        if (!whtLegacyZig.ok) return jsonError(422, whtLegacyZig.error);
        const whtS80Usd = parseStrictNonNegativeAmount(body.withholding_section80_usd, "Section 80 WHT (USD)");
        if (!whtS80Usd.ok) return jsonError(422, whtS80Usd.error);
        const whtS80Zig = parseStrictNonNegativeAmount(body.withholding_section80_zig, "Section 80 WHT (ZiG)");
        if (!whtS80Zig.ok) return jsonError(422, whtS80Zig.error);
        const whtDirUsd = parseStrictNonNegativeAmount(body.withholding_directors_fees_usd, "Directors' fees WHT (USD)");
        if (!whtDirUsd.ok) return jsonError(422, whtDirUsd.error);
        const whtDirZig = parseStrictNonNegativeAmount(body.withholding_directors_fees_zig, "Directors' fees WHT (ZiG)");
        if (!whtDirZig.ok) return jsonError(422, whtDirZig.error);
        const whtOtherUsd = parseStrictNonNegativeAmount(body.withholding_other_usd, "Other WHT (USD)");
        if (!whtOtherUsd.ok) return jsonError(422, whtOtherUsd.error);
        const whtOtherZig = parseStrictNonNegativeAmount(body.withholding_other_zig, "Other WHT (ZiG)");
        if (!whtOtherZig.ok) return jsonError(422, whtOtherZig.error);

        const resolvedWht = resolveWithholdingBreakdown({
          withholding_credits_usd: whtLegacyUsd.value,
          withholding_credits_zig: whtLegacyZig.value,
          withholding_section80_usd: body.withholding_section80_usd !== undefined ? whtS80Usd.value : undefined,
          withholding_section80_zig: body.withholding_section80_zig !== undefined ? whtS80Zig.value : undefined,
          withholding_directors_fees_usd: body.withholding_directors_fees_usd !== undefined ? whtDirUsd.value : undefined,
          withholding_directors_fees_zig: body.withholding_directors_fees_zig !== undefined ? whtDirZig.value : undefined,
          withholding_other_usd: body.withholding_other_usd !== undefined ? whtOtherUsd.value : undefined,
          withholding_other_zig: body.withholding_other_zig !== undefined ? whtOtherZig.value : undefined,
        });

        const sportsSpendUsd = parseStrictNonNegativeAmount(body.sports_expenditure_credit_usd, "Section 13C expenditure (USD)");
        if (!sportsSpendUsd.ok) return jsonError(422, sportsSpendUsd.error);
        const sportsSpendZig = parseStrictNonNegativeAmount(body.sports_expenditure_credit_zig, "Section 13C expenditure (ZiG)");
        if (!sportsSpendZig.ok) return jsonError(422, sportsSpendZig.error);
        const sportsBfUsd = parseStrictNonNegativeAmount(body.sports_credit_brought_forward_usd, "Section 13C opening balance (USD)");
        if (!sportsBfUsd.ok) return jsonError(422, sportsBfUsd.error);
        const sportsBfZig = parseStrictNonNegativeAmount(body.sports_credit_brought_forward_zig, "Section 13C opening balance (ZiG)");
        if (!sportsBfZig.ok) return jsonError(422, sportsBfZig.error);

        const sportsActivityType: QpdStoredInput["sports_activity_type"] =
          body.sports_activity_type === "rural_sports_academy"
            ? "rural_sports_academy"
            : body.sports_activity_type === "registered_youth_development_programme"
              ? "registered_youth_development_programme"
              : null;
        if (
          typeof body.sports_activity_type === "string" &&
          body.sports_activity_type.trim() !== "" &&
          sportsActivityType === null
        ) {
          return jsonError(422, "Select a rural sports academy or a registered youth development programme.");
        }
        const sportsBroughtForwardTaxYear =
          body.sports_credit_brought_forward_tax_year !== null &&
          body.sports_credit_brought_forward_tax_year !== undefined &&
          body.sports_credit_brought_forward_tax_year !== ""
            ? Number(body.sports_credit_brought_forward_tax_year)
            : null;
        const sportsExchangeRateSource =
          typeof body.sports_exchange_rate_source === "string"
            ? body.sports_exchange_rate_source.trim()
            : body.sports_exchange_rate_source === null
              ? ""
              : undefined;

        const exchangeRateSource =
          typeof body.exchange_rate_source === "string" && body.exchange_rate_source.trim()
            ? body.exchange_rate_source.trim().slice(0, 255)
            : null;
        const rawExchangeRateDate =
          typeof body.exchange_rate_date === "string" ? body.exchange_rate_date.trim() : "";
        if (rawExchangeRateDate && !/^\d{4}-\d{2}-\d{2}$/.test(rawExchangeRateDate)) {
          return jsonError(422, "Exchange rate date must use YYYY-MM-DD format.");
        }
        const exchangeRateDate = rawExchangeRateDate || null;
        const exchangeRateOrigin: "user_entered" | "retrieved" | null =
          body.exchange_rate_origin === "retrieved"
            ? "retrieved"
            : body.exchange_rate_origin === "user_entered"
              ? "user_entered"
              : null;

        const engineInput: EngineQpdInput & QpdStoredInput = {
          usd_sales: usdSales,
          zig_sales: zigSales,
          tax_year: taxYear,
          usd_expenses: usdExpParsed.value,
          zig_expenses: zigExpParsed.value,
          usd_adjustments: usdAdjParsed.value,
          zig_adjustments: zigAdjParsed.value,
          exchange_rate: exchangeRate,
          exchange_rate_source: exchangeRateSource,
          exchange_rate_date: exchangeRateDate,
          exchange_rate_origin: exchangeRateOrigin,
          tax_rate: taxRate,
          aids_levy_rate: aidsLevyRate,
          quarter,
          previous_qpds_paid_usd: prevUsd,
          previous_qpds_paid_zig: prevZig,
          assessed_loss_usd: assessedLossUsd.value,
          assessed_loss_zig: assessedLossZig.value,
          other_tax_credits_usd: otherCreditsUsd.value,
          other_tax_credits_zig: otherCreditsZig.value,
          other_tax_credit_reference:
            typeof body.other_tax_credit_reference === "string"
              ? body.other_tax_credit_reference.trim()
              : null,
          withholding_credits_usd: resolvedWht.totalUsd,
          withholding_credits_zig: resolvedWht.totalZig,
          withholding_section80_usd: resolvedWht.section80Usd,
          withholding_section80_zig: resolvedWht.section80Zig,
          withholding_directors_fees_usd: resolvedWht.directorsUsd,
          withholding_directors_fees_zig: resolvedWht.directorsZig,
          withholding_other_usd: resolvedWht.otherUsd,
          withholding_other_zig: resolvedWht.otherZig,
          withholding_credit_reference:
            typeof body.withholding_credit_reference === "string"
              ? body.withholding_credit_reference.trim()
              : null,
          sports_expenditure_credit_usd: sportsSpendUsd.value,
          sports_expenditure_credit_zig: sportsSpendZig.value,
          sports_activity_type: sportsActivityType,
          sports_programme_name:
            typeof body.sports_programme_name === "string"
              ? body.sports_programme_name.trim()
              : null,
          sports_programme_registration_reference:
            typeof body.sports_programme_registration_reference === "string"
              ? body.sports_programme_registration_reference.trim()
              : null,
          sports_rural_location:
            typeof body.sports_rural_location === "string"
              ? body.sports_rural_location.trim()
              : null,
          sports_rural_academy_qualification_confirmed: Boolean(
            body.sports_rural_academy_qualification_confirmed
          ),
          sports_expenditure_date:
            typeof body.sports_expenditure_date === "string"
              ? body.sports_expenditure_date.trim()
              : null,
          sports_prior_year_tax_compliant: Boolean(body.sports_prior_year_tax_compliant),
          sports_nssa_compliant: Boolean(body.sports_nssa_compliant),
          sports_evidence_reference:
            typeof body.sports_evidence_reference === "string"
              ? body.sports_evidence_reference.trim()
              : null,
          sports_corporate_taxpayer_confirmed: Boolean(
            body.sports_corporate_taxpayer_confirmed
          ),
          sports_exchange_rate_source: sportsExchangeRateSource,
          sports_credit_brought_forward_usd: sportsBfUsd.value,
          sports_credit_brought_forward_zig: sportsBfZig.value,
          sports_credit_brought_forward_tax_year: Number.isInteger(sportsBroughtForwardTaxYear)
            ? sportsBroughtForwardTaxYear
            : null,
          sports_credit_brought_forward_reference:
            typeof body.sports_credit_brought_forward_reference === "string"
              ? body.sports_credit_brought_forward_reference.trim()
              : null,
          taxpayer_category: business.taxpayer_category,
          special_qpd_case: business.special_qpd_case,
          registered_with_zimra: business.registered_with_zimra,
          notice58_trade_type: business.notice58_trade_type,
          years_in_operation: business.years_in_operation,
          manufacturing_export_percent: business.manufacturing_export_percent,
        };

        if (sportsBfUsd.value > 0 || sportsBfZig.value > 0) {
          const priorYearMap = await getLatestByQuarter(businessId, taxYear - 1);
          if (priorYearMap.size > 0) {
            const latestPriorQ = Math.max(...Array.from(priorYearMap.keys()));
            const latestPrior = priorYearMap.get(latestPriorQ)!;
            const priorClosingUsd = Number(latestPrior.result_json.sports_credit_carried_forward_usd ?? 0);
            const priorClosingZig = Number(latestPrior.result_json.sports_credit_carried_forward_zig ?? 0);
            if (sportsBfUsd.value > priorClosingUsd + 0.01 || sportsBfZig.value > priorClosingZig + 0.01) {
              return jsonError(
                422,
                `Claimed Section 13C brought-forward balance exceeds the substantiated closing balance carried forward from ${taxYear - 1} (USD ${priorClosingUsd.toFixed(2)} / ZiG ${priorClosingZig.toFixed(2)}).`
              );
            }
          }
        }

        try {
          const result = calculateQpd(engineInput);
          const calcId = newId();
          const nowIso = new Date().toISOString();
          if (
            body.carry_confirmed_payment !== undefined &&
            body.carry_confirmed_payment !== null &&
            typeof body.carry_confirmed_payment !== "boolean"
          ) {
            return jsonError(422, "carry_confirmed_payment must be a boolean");
          }
          const shouldCarryConfirmedPayment = body.carry_confirmed_payment ?? true;

          if (await ensurePgSchema()) {
            const pgRecord: StoredCalculation = {
              id: calcId,
              business_id: businessId,
              tax_year: taxYear,
              quarter_label: quarterLabel,
              quarter,
              input_json: engineInput,
              result_json: result,
              actual_usd_paid: null,
              actual_zig_paid: null,
              payment_confirmed_at: null,
              status: "active",
              superseded_by_id: null,
              voided_at: null,
              payments: [],
              created_at: nowIso,
            };
            const created = await pgCreateCalculationAndSupersedeAtomic(
              pgRecord,
              shouldCarryConfirmedPayment,
              user.id
            );
            return NextResponse.json(created, { status: 201 });
          }

          const priorSameQuarter = existingCalcs
            .filter(
              (c) =>
                c.tax_year === taxYear &&
                c.quarter === quarter &&
                (c.status ?? "active") === "active"
            )
            .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];

          const carriedPayments: StoredPayment[] = [];
          let carriedUsdPaid: number | null = null;
          let carriedZigPaid: number | null = null;
          let carriedConfirmedAt: string | null = null;

          if (shouldCarryConfirmedPayment && priorSameQuarter) {
            if ((priorSameQuarter.payments ?? []).length > 0) {
              for (const oldP of priorSameQuarter.payments) {
                carriedPayments.push({
                  ...oldP,
                  id: newId(),
                  calculation_id: calcId,
                  idempotency_key: null,
                  source_payment_id: oldP.source_payment_id ?? oldP.id,
                  is_date_inferred: Boolean(oldP.is_date_inferred),
                  created_at: nowIso,
                });
              }
              const net = netLedgerTotals(carriedPayments);
              if (net.usd > 0 || net.zig > 0) {
                carriedUsdPaid = Math.max(0, net.usd);
                carriedZigPaid = Math.max(0, net.zig);
                carriedConfirmedAt = priorSameQuarter.payment_confirmed_at ?? nowIso;
              }
            } else if (priorSameQuarter.payment_confirmed_at !== null) {
              carriedUsdPaid = priorSameQuarter.actual_usd_paid ?? 0;
              carriedZigPaid = priorSameQuarter.actual_zig_paid ?? 0;
              carriedConfirmedAt = priorSameQuarter.payment_confirmed_at;
              const payDate = priorSameQuarter.payment_confirmed_at.slice(0, 10);
              if (carriedUsdPaid > 0) {
                carriedPayments.push({
                  id: newId(),
                  calculation_id: calcId,
                  business_id: businessId,
                  payment_date: payDate,
                  currency: "USD",
                  amount: carriedUsdPaid,
                  reference: "Carried forward from superseded calculation",
                  evidence_reference: null,
                  is_reversal: false,
                  idempotency_key: null,
                  source_payment_id: null,
                  is_date_inferred: true,
                  created_by: user.id,
                  created_at: nowIso,
                });
              }
              if (carriedZigPaid > 0) {
                carriedPayments.push({
                  id: newId(),
                  calculation_id: calcId,
                  business_id: businessId,
                  payment_date: payDate,
                  currency: "ZIG",
                  amount: carriedZigPaid,
                  reference: "Carried forward from superseded calculation",
                  evidence_reference: null,
                  is_reversal: false,
                  idempotency_key: null,
                  source_payment_id: null,
                  is_date_inferred: true,
                  created_by: user.id,
                  created_at: nowIso,
                });
              }
            }
          }

          const record: StoredCalculation = {
            id: calcId,
            business_id: businessId,
            tax_year: taxYear,
            quarter_label: quarterLabel,
            quarter,
            input_json: engineInput,
            result_json: result,
            actual_usd_paid: carriedUsdPaid,
            actual_zig_paid: carriedZigPaid,
            payment_confirmed_at: carriedConfirmedAt,
            status: "active",
            superseded_by_id: null,
            voided_at: null,
            payments: carriedPayments,
            created_at: nowIso,
          };
          await dbInsertCalculation(record);
          await dbSupersedeQuarterCalculations(businessId, taxYear, quarter, calcId);
          return NextResponse.json(record, { status: 201 });
        } catch (err) {
          return jsonError(422, err instanceof Error ? err.message : "Invalid calculation input");
        }
      }

      const calcId = segments[3];
      if (calcId) {
        const calc = await dbGetCalculation(businessId, calcId);
        if (!calc) return jsonError(404, "Calculation not found");

        if (segments.length === 4 && method === "GET") return NextResponse.json(calc);
        if (segments.length === 4 && method === "DELETE") {
          if ((calc.status ?? "active") !== "active") {
            return jsonError(
              409,
              "Superseded or voided calculations are retained in the audit trail and cannot be deleted."
            );
          }
          if (calc.payment_confirmed_at !== null || (calc.payments?.length ?? 0) > 0) {
            return jsonError(
              409,
              "Calculations with recorded payments cannot be deleted — revise or void the calculation instead."
            );
          }
          await dbDeleteCalculation(businessId, calcId);
          return new NextResponse(null, { status: 204 });
        }
        if (segments.length === 5 && segments[4] === "void" && method === "POST") {
          if (await ensurePgSchema()) {
            const voidRes = await pgVoidCalculationAtomic(businessId, calcId);
            if (voidRes.kind === "not_found") return jsonError(404, "Calculation not found");
            if (voidRes.kind === "conflict") {
              return jsonError(409, `Calculation is already ${voidRes.status} and cannot be voided.`);
            }
            return NextResponse.json(voidRes.calculation);
          }
          const currentStatus = calc.status ?? "active";
          if (currentStatus !== "active") {
            return jsonError(409, `Calculation is already ${currentStatus} and cannot be voided.`);
          }
          const voided = await dbVoidCalculation(businessId, calcId);
          if (!voided) return jsonError(404, "Calculation not found");
          return NextResponse.json(voided);
        }
        if (segments.length === 5 && segments[4] === "payments") {
          if (method === "GET") {
            return NextResponse.json(calc.payments ?? []);
          }
          if (method === "POST") {
            const body = await parseJson<{
              payment_date?: string;
              currency?: string;
              amount?: number;
              reference?: string | null;
              evidence_reference?: string | null;
              is_reversal?: boolean;
              idempotency_key?: string | null;
            }>(req);
            const rawHeaderKey = req.headers.get("idempotency-key")?.trim() || null;
            const rawBodyKey =
              typeof body?.idempotency_key === "string" ? body.idempotency_key.trim() || null : null;
            if (rawHeaderKey && rawBodyKey && rawHeaderKey !== rawBodyKey) {
              return jsonError(422, "Conflicting Idempotency-Key header and body values");
            }
            const idempotencyKey = rawHeaderKey ?? rawBodyKey;
            if (idempotencyKey && idempotencyKey.length > 128) {
              return jsonError(422, "Idempotency key cannot exceed 128 characters");
            }

            if (idempotencyKey && !(await ensurePgSchema())) {
              const existingDup = (calc.payments ?? []).find(
                (p) => p.idempotency_key && p.idempotency_key === idempotencyKey
              );
              if (existingDup) {
                return NextResponse.json(existingDup, { status: 200 });
              }
            }

            if ((calc.status ?? "active") !== "active" && !(await ensurePgSchema())) {
              return jsonError(422, "Cannot record payments against a superseded or voided calculation.");
            }
            const currency = body?.currency === "ZIG" ? "ZIG" : body?.currency === "USD" ? "USD" : null;
            if (!currency) return jsonError(422, "Payment currency must be USD or ZIG");
            const amount = Number(body?.amount);
            if (!Number.isFinite(amount) || !(amount > 0)) {
              return jsonError(422, "Payment amount must be greater than zero");
            }
            const paymentDate = (body?.payment_date || "").trim() || new Date().toISOString().slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) {
              return jsonError(422, "Payment date must use YYYY-MM-DD format");
            }
            const isReversal = Boolean(body?.is_reversal);

            const payment: StoredPayment = {
              id: newId(),
              calculation_id: calcId,
              business_id: businessId,
              payment_date: paymentDate,
              currency,
              amount: Math.round(amount * 100) / 100,
              reference: body?.reference?.trim() || null,
              evidence_reference: body?.evidence_reference?.trim() || null,
              is_reversal: isReversal,
              idempotency_key: idempotencyKey,
              source_payment_id: null,
              is_date_inferred: false,
              created_by: user.id,
              created_at: new Date().toISOString(),
            };

            if (await ensurePgSchema()) {
              const pgRes = await pgRecordPaymentAtomic(businessId, calcId, payment);
              if (pgRes.kind === "not_found") return jsonError(404, "Calculation not found");
              if (pgRes.kind === "duplicate") return NextResponse.json(pgRes.payment, { status: 200 });
              if (pgRes.kind === "conflict" || pgRes.kind === "validation_error") {
                return jsonError(422, pgRes.detail);
              }
              return NextResponse.json(pgRes.payment, { status: 201 });
            }

            const currentNet = netLedgerTotals(calc.payments ?? []);
            if (isReversal) {
              const available = currency === "USD" ? currentNet.usd : currentNet.zig;
              if (amount > available + 0.005) {
                return jsonError(
                  422,
                  `Reversal amount (${amount.toFixed(2)} ${currency}) exceeds recorded payments (${available.toFixed(2)} ${currency}).`
                );
              }
            }
            await dbRecordPayment(calc, payment);
            return NextResponse.json(payment, { status: 201 });
          }
        }
        if (segments.length === 5 && segments[4] === "confirm-payment" && method === "POST") {
          if ((calc.status ?? "active") !== "active") {
            return jsonError(422, "Cannot update payments on a superseded or voided calculation.");
          }
          const body = await parseJson<{
            actual_usd_paid?: number;
            actual_zig_paid?: number;
            payment_date?: string;
            reference?: string | null;
            evidence_reference?: string | null;
          }>(req);
          const usd = Number(body?.actual_usd_paid ?? 0);
          const zig = Number(body?.actual_zig_paid ?? 0);
          if (!Number.isFinite(usd) || !Number.isFinite(zig) || usd < 0 || zig < 0) {
            return jsonError(422, "Payment amounts must be valid non-negative numbers");
          }
          if (body?.payment_date !== undefined && body?.payment_date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(body.payment_date).trim())) {
            return jsonError(422, "Payment date must use YYYY-MM-DD format");
          }
          try {
            const updated = await dbConfirmCalculationPayment(
              businessId,
              calcId,
              Math.round(usd * 100) / 100,
              Math.round(zig * 100) / 100,
              new Date().toISOString(),
              {
                paymentDate: body?.payment_date,
                reference: body?.reference,
                evidenceReference: body?.evidence_reference,
                userId: user.id,
              }
            );
            if (!updated) return jsonError(404, "Calculation not found");
            return NextResponse.json(updated);
          } catch (err) {
            return jsonError(422, err instanceof Error ? err.message : "Cannot update payments on this calculation.");
          }
        }
      }
    }

    // --- Capital Assets ---
    if (segments[2] === "assets") {
      if (segments.length === 3 && method === "GET") {
        return NextResponse.json(await dbListAssets(businessId));
      }

      if (segments.length === 3 && method === "POST") {
        const body = await parseJson<{
          description?: string;
          category?: AssetCategory;
          cost_usd?: number;
          cost_zig?: number;
          year_acquired?: number;
          elect_sia?: boolean;
        }>(req);
        const desc = (body?.description || "").trim();
        if (!desc) return jsonError(422, "Description is required");
        const category = body?.category || "machinery_other";
        if (!VALID_ASSET_CATEGORIES.includes(category)) {
          return jsonError(422, "Invalid asset category");
        }
        const costUsd = Number(body?.cost_usd ?? 0);
        const costZig = Number(body?.cost_zig ?? 0);
        if (!Number.isFinite(costUsd) || !Number.isFinite(costZig) || costUsd < 0 || costZig < 0) {
          return jsonError(422, "Asset costs must be valid non-negative numbers");
        }
        if (costUsd === 0 && costZig === 0) {
          return jsonError(422, "Enter a USD or ZiG asset cost");
        }
        const yearAcquired = Number(body?.year_acquired ?? new Date().getFullYear());
        if (!Number.isInteger(yearAcquired) || yearAcquired < 2000 || yearAcquired > 2100) {
          return jsonError(422, "Year acquired must be between 2000 and 2100");
        }
        const asset: StoredAsset = {
          id: newId(),
          userId: user.id,
          business_id: businessId,
          description: desc,
          category,
          cost_usd: costUsd,
          cost_zig: costZig,
          year_acquired: yearAcquired,
          elect_sia: Boolean(body?.elect_sia),
          created_at: new Date().toISOString(),
        };
        await dbInsertAsset(asset);
        return NextResponse.json(asset, { status: 201 });
      }

      if (segments.length === 4 && segments[3] === "allowance" && method === "GET") {
        const yearParam = req.nextUrl.searchParams.get("tax_year");
        const taxYear = yearParam ? parseInt(yearParam, 10) : defaultTaxYear();
        if (!Number.isInteger(taxYear) || taxYear < 2000 || taxYear > 2100) {
          return jsonError(422, "Tax year must be between 2000 and 2100");
        }
        let totalUsd = 0;
        let totalZig = 0;
        const assets = await dbListAssets(businessId);
        for (const a of assets) {
          totalUsd += computeCapitalAllowance(
            { category: a.category, cost: a.cost_usd, year_acquired: a.year_acquired, elect_sia: a.elect_sia },
            taxYear
          );
          totalZig += computeCapitalAllowance(
            { category: a.category, cost: a.cost_zig, year_acquired: a.year_acquired, elect_sia: a.elect_sia },
            taxYear
          );
        }
        return NextResponse.json({
          tax_year: taxYear,
          total_allowance_usd: totalUsd,
          total_allowance_zig: totalZig,
        });
      }

      if (segments.length === 4 && method === "DELETE") {
        const ok = await dbDeleteAsset(businessId, segments[3]);
        if (!ok) return jsonError(404, "Asset not found");
        return new NextResponse(null, { status: 204 });
      }
    }

    // --- Monthly Income ---
    if (segments[2] === "monthly-income" && segments[3]) {
      const taxYear = parseInt(segments[3], 10);
      if (!Number.isInteger(taxYear) || taxYear < 2000 || taxYear > 2100) {
        return jsonError(422, "Invalid tax year");
      }

      if (method === "GET") {
        return NextResponse.json(await dbGetMonthlyIncome(businessId, taxYear));
      }

      if (method === "PUT") {
        const body = await parseJson<{ entries?: MonthlyIncomeEntry[] }>(req);
        if (body?.entries !== undefined && !Array.isArray(body.entries)) {
          return jsonError(422, "Monthly income entries must be an array");
        }
        const sorted = await dbSaveMonthlyIncome(businessId, taxYear, body?.entries || []);
        return NextResponse.json(sorted);
      }
    }

    // --- Compliance / Reconciliation ---
    if (segments[2] === "compliance" && method === "GET") {
      const yearParam = req.nextUrl.searchParams.get("tax_year");
      const taxYear = yearParam ? parseInt(yearParam, 10) : defaultTaxYear();
      if (!Number.isInteger(taxYear) || taxYear < 2000 || taxYear > 2100) {
        return jsonError(422, "Tax year must be between 2000 and 2100");
      }
      const rules = getTaxRules(taxYear);
      const latestByQuarter = await getLatestByQuarter(businessId, taxYear);

      const quarters = [1, 2, 3, 4].map((q) => {
        const record = latestByQuarter.get(q);
        if (!record) {
          return {
            quarter: q,
            quarter_label: `Q${q}`,
            due_date: rules.qpdPaymentDates[q],
            has_calculation: false,
            calculation_id: null,
            calculated_at: null,
            projected_annual_profit_usd: null,
            projected_annual_profit_zig: null,
            total_projected_tax_usd: null,
            total_projected_tax_zig: null,
            cumulative_percentage: null,
            required_cumulative_tax_usd: null,
            required_cumulative_tax_zig: null,
            previous_paid_usd: null,
            previous_paid_zig: null,
            net_due_usd: null,
            net_due_zig: null,
            actual_usd_paid: null,
            actual_zig_paid: null,
            payment_confirmed_at: null,
          };
        }
        const r = record.result_json;
        return {
          quarter: q,
          quarter_label: record.quarter_label,
          due_date: r.due_date ?? rules.qpdPaymentDates[q],
          has_calculation: true,
          calculation_id: record.id,
          calculated_at: record.created_at,
          projected_annual_profit_usd: r.taxable_profit_usd,
          projected_annual_profit_zig: r.taxable_profit_zig,
          total_projected_tax_usd: r.total_tax_usd,
          total_projected_tax_zig: r.total_tax_zig,
          cumulative_percentage: r.cumulative_percentage,
          required_cumulative_tax_usd: r.cumulative_due_usd,
          required_cumulative_tax_zig: r.cumulative_due_zig,
          previous_paid_usd: r.previous_paid_usd,
          previous_paid_zig: r.previous_paid_zig,
          net_due_usd: r.net_payable_usd,
          net_due_zig: r.net_payable_zig,
          actual_usd_paid: record.actual_usd_paid,
          actual_zig_paid: record.actual_zig_paid,
          payment_confirmed_at: record.payment_confirmed_at,
          rule_mode: r.rule_mode ?? null,
        };
      });

      const calculatedQuarters = quarters.filter((q) => q.has_calculation).map((q) => q.quarter);
      const latestCalculatedQuarter =
        calculatedQuarters.length > 0 ? Math.max(...calculatedQuarters) : null;
      const quartersMissing = quarters.filter((q) => !q.has_calculation).map((q) => q.quarter);
      const quartersUnconfirmed = quarters
        .filter(
          (q) =>
            q.has_calculation &&
            q.payment_confirmed_at === null &&
            !((q.net_due_usd ?? 0) <= 0.01 && (q.net_due_zig ?? 0) <= 0.01)
        )
        .map((q) => q.quarter);

      if (latestCalculatedQuarter === null) {
        return NextResponse.json({
          business_id: businessId,
          tax_year: taxYear,
          has_data: false,
          overall_status: null,
          usd: null,
          zig: null,
          latest_calculated_quarter: null,
          quarters_missing: quartersMissing,
          quarters_unconfirmed: quartersUnconfirmed,
          quarters,
        });
      }

      const totalRemittedUsd = quarters
        .filter((q) => q.payment_confirmed_at !== null && q.actual_usd_paid !== null)
        .reduce((s, q) => s + (q.actual_usd_paid || 0), 0);
      const totalRemittedZig = quarters
        .filter((q) => q.payment_confirmed_at !== null && q.actual_zig_paid !== null)
        .reduce((s, q) => s + (q.actual_zig_paid || 0), 0);

      const latestRow = quarters.find((q) => q.quarter === latestCalculatedQuarter)!;
      const dual = assessAccuracyDual(
        latestRow.total_projected_tax_usd || 0,
        latestRow.total_projected_tax_zig || 0,
        totalRemittedUsd,
        totalRemittedZig,
        false
      );

      return NextResponse.json({
        business_id: businessId,
        tax_year: taxYear,
        has_data: true,
        overall_status: dual.overall_status,
        usd: dual.usd,
        zig: dual.zig,
        latest_calculated_quarter: latestCalculatedQuarter,
        quarters_missing: quartersMissing,
        quarters_unconfirmed: quartersUnconfirmed,
        quarters,
      });
    }

    // --- Working Papers Exports ---
    if (segments[2] === "export" && method === "GET") {
      const yearParam = req.nextUrl.searchParams.get("tax_year");
      const taxYear = yearParam ? parseInt(yearParam, 10) : defaultTaxYear();
      if (!Number.isInteger(taxYear) || taxYear < 2000 || taxYear > 2100) {
        return jsonError(422, "Tax year must be between 2000 and 2100");
      }
      const {
        buildQuarterExportData,
        buildWorkingPapersPdf,
        buildWorkingPapersWorkbook,
      } = await import("@/lib/server/exports");
      const { parseWorkingPaperMetaParams, workingPaperMetaFromBusiness } = await import("@/lib/workingPaperMeta");
      const queryMeta = parseWorkingPaperMetaParams(req.nextUrl.searchParams);
      const savedMeta = workingPaperMetaFromBusiness(business);
      const sp = req.nextUrl.searchParams;
      const wpMeta = {
        firmName: sp.has("firm_name") ? queryMeta.firmName : savedMeta.firmName,
        tinNumber: sp.has("tin_number") ? queryMeta.tinNumber : savedMeta.tinNumber,
        clientRef: sp.has("client_ref") ? queryMeta.clientRef : savedMeta.clientRef,
        preparedBy: sp.has("prepared_by") ? queryMeta.preparedBy : savedMeta.preparedBy,
        reviewedBy: sp.has("reviewed_by") ? queryMeta.reviewedBy : savedMeta.reviewedBy,
      };
      const latestByQuarter = await getLatestByQuarter(businessId, taxYear);
      const exportData = buildQuarterExportData(latestByQuarter, taxYear);

      if (segments[3] === "pdf") {
        const pdfBytes = buildWorkingPapersPdf(business.name, taxYear, exportData, wpMeta);
        const filename = `${safeFileSegment(business.name)}-QPD-Working-Papers-${taxYear}.pdf`;
        return new NextResponse(new Uint8Array(pdfBytes), {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": `attachment; filename="${filename}"`,
          },
        });
      }

      if (segments[3] === "excel") {
        const xlsxBuf = buildWorkingPapersWorkbook(business.name, taxYear, exportData, wpMeta);
        const filename = `${safeFileSegment(business.name)}-QPD-Working-Papers-${taxYear}.xlsx`;
        return new NextResponse(new Uint8Array(xlsxBuf), {
          status: 200,
          headers: {
            "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": `attachment; filename="${filename}"`,
          },
        });
      }
    }
  }

  return jsonError(404, "Not found");
}

async function dispatchRequest(req: NextRequest, segments: string[]): Promise<NextResponse> {
  const requestId = req.headers.get("x-request-id")?.trim() || crypto.randomUUID();
  const attachRequestId = (res: NextResponse): NextResponse => {
    res.headers.set("X-Request-ID", requestId);
    return res;
  };
  try {
    const res = await handleRequest(req, segments);
    return attachRequestId(res);
  } catch (err) {
    if (err instanceof PgUnavailableError) {
      console.warn(`[Twelve C API ${requestId}] Database temporarily unavailable:`, err.message);
      return attachRequestId(jsonError(503, "Database temporarily unavailable. Please try again."));
    }
    console.error(`[Twelve C API error ${requestId}]`, err);
    return attachRequestId(jsonError(500, "Internal server error"));
  }
}

export async function GET(req: NextRequest, context: { params: { path: string[] } }) {
  return dispatchRequest(req, context.params.path ?? []);
}

export async function POST(req: NextRequest, context: { params: { path: string[] } }) {
  return dispatchRequest(req, context.params.path ?? []);
}

export async function PUT(req: NextRequest, context: { params: { path: string[] } }) {
  return dispatchRequest(req, context.params.path ?? []);
}

export async function PATCH(req: NextRequest, context: { params: { path: string[] } }) {
  return dispatchRequest(req, context.params.path ?? []);
}

export async function DELETE(req: NextRequest, context: { params: { path: string[] } }) {
  return dispatchRequest(req, context.params.path ?? []);
}
