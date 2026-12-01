import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  createJwt,
  generateOtp6,
  generateQrFallbackDataUri,
  generateTotpSecret,
  getProvisioningUri,
  hashPassword,
  sendCodeEmail,
  sha256Hex,
  verifyJwt,
  verifyPassword,
  verifyTotpCode,
} from "@/lib/server/auth";
import {
  buildQuarterExportData,
  buildWorkingPapersPdf,
  buildWorkingPapersWorkbook,
} from "@/lib/server/exports";
import {
  findUserByEmail,
  findUserByGoogleId,
  getStore,
  newId,
  StoredBusiness,
  StoredCalculation,
  StoredUser,
  toUserOut,
  VALID_ASSET_CATEGORIES,
} from "@/lib/server/store";
import {
  assessAccuracyDual,
  calculateQpd,
  computeCapitalAllowance,
  getTaxRules,
} from "@/lib/server/zimraEngine";
import {
  AssetCategory,
  CurrencyExpensesIn,
  MonthlyIncomeEntry,
  MonthlyIncomeEntryOut,
} from "@/lib/types";

export const dynamic = "force-dynamic";

const REFRESH_COOKIE = "refresh_token";
const STUDY_REFRESH_COOKIE = "study_refresh_token";
const COOKIE_PATH = "/api/auth";
const ACCESS_TTL_SEC = (Number(process.env.ACCESS_TOKEN_EXPIRE_MINUTES) || 15) * 60;
const REFRESH_TTL_DAYS = Number(process.env.REFRESH_TOKEN_EXPIRE_DAYS) || 7;
const CODE_EXPIRE_MS = (Number(process.env.EMAIL_VERIFICATION_CODE_EXPIRE_MINUTES) || 15) * 60 * 1000;

function jsonError(status: number, detail: string) {
  return NextResponse.json({ detail }, { status });
}

function isSecureRequest(req: NextRequest): boolean {
  const proto = req.headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim() === "https";
  return req.url.startsWith("https://");
}

function cookieOptions(req: NextRequest, maxAge?: number) {
  const secure = isSecureRequest(req);
  return {
    httpOnly: true,
    path: COOKIE_PATH,
    secure,
    sameSite: (secure ? "none" : "lax") as "none" | "lax",
    ...(maxAge !== undefined ? { maxAge } : {}),
  };
}

function issueRefreshToken(userId: string): string {
  const raw = crypto.randomBytes(48).toString("base64url");
  const tokenHash = sha256Hex(raw);
  getStore().refreshTokens.set(tokenHash, {
    tokenHash,
    userId,
    expiresAt: Date.now() + REFRESH_TTL_DAYS * 86400 * 1000,
    revoked: false,
  });
  return raw;
}

function getValidRefreshRecord(rawToken: string | undefined) {
  if (!rawToken) return null;
  const record = getStore().refreshTokens.get(sha256Hex(rawToken));
  if (!record || record.revoked || record.expiresAt < Date.now()) return null;
  return record;
}

function revokeAllTokensForUser(userId: string) {
  for (const rec of getStore().refreshTokens.values()) {
    if (rec.userId === userId) rec.revoked = true;
  }
}

function issueSessionResponse(req: NextRequest, user: StoredUser, isStudy: boolean): NextResponse {
  const accessToken = createJwt(user.id, "access", ACCESS_TTL_SEC);
  const refreshRaw = issueRefreshToken(user.id);
  const res = NextResponse.json({ access_token: accessToken, token_type: "bearer" });
  const maxAge = REFRESH_TTL_DAYS * 86400;
  if (isStudy) {
    res.cookies.set(STUDY_REFRESH_COOKIE, refreshRaw, cookieOptions(req, maxAge));
  } else {
    res.cookies.delete({ name: STUDY_REFRESH_COOKIE, path: COOKIE_PATH });
    res.cookies.set(REFRESH_COOKIE, refreshRaw, cookieOptions(req, maxAge));
  }
  return res;
}

function authenticate(req: NextRequest): StoredUser | null {
  const auth = req.headers.get("authorization") || "";
  if (!auth.toLowerCase().startsWith("bearer ")) return null;
  const token = auth.slice(7).trim();
  const userId = verifyJwt(token, "access");
  if (!userId) return null;
  const user = getStore().users.get(userId);
  if (!user || !user.isActive) return null;
  return user;
}

function getOwnedBusiness(user: StoredUser, businessId: string): StoredBusiness | null {
  const b = getStore().businesses.get(businessId);
  if (!b || b.userId !== user.id) return null;
  return b;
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

function sanitizeExpenses(raw: Partial<CurrencyExpensesIn> | undefined): CurrencyExpensesIn {
  return {
    cost_of_sales: Math.max(0, Number(raw?.cost_of_sales) || 0),
    salaries: Math.max(0, Number(raw?.salaries) || 0),
    other_expenses: Math.max(0, Number(raw?.other_expenses) || 0),
    capital_allowances: Math.max(0, Number(raw?.capital_allowances) || 0),
  };
}

function safeFileSegment(value: string): string {
  return value.replace(/[\\/:*?"<>|]/g, "").trim().replace(/\s+/g, "-") || "business";
}

function getLatestByQuarter(businessId: string, taxYear: number): Map<number, StoredCalculation> {
  const matching = Array.from(getStore().calculations.values())
    .filter((c) => c.business_id === businessId && c.tax_year === taxYear)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  const map = new Map<number, StoredCalculation>();
  for (const c of matching) {
    if (!map.has(c.quarter)) map.set(c.quarter, c);
  }
  return map;
}

async function handleRequest(req: NextRequest, segments: string[]): Promise<NextResponse> {
  const method = req.method.toUpperCase();
  const store = getStore();
  const route = "/" + segments.join("/");

  // --- Health ---
  if (route === "/" && method === "GET") {
    return NextResponse.json({ status: "ok" });
  }

  // --- Auth routes ---
  if (route === "/auth/study-session" && method === "POST") {
    const existingRaw = req.cookies.get(STUDY_REFRESH_COOKIE)?.value;
    const existingRec = getValidRefreshRecord(existingRaw);
    if (existingRec) {
      const existingUser = store.users.get(existingRec.userId);
      if (existingUser && existingUser.isActive && existingUser.isStudyGuest) {
        existingRec.revoked = true;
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
      verificationCodeHash: null,
      verificationCodeExpiresAt: null,
      verificationAttempts: 0,
      resetCodeHash: null,
      resetCodeExpiresAt: null,
      resetAttempts: 0,
      createdAt: new Date().toISOString(),
    };
    store.users.set(guest.id, guest);
    return issueSessionResponse(req, guest, true);
  }

  if (route === "/auth/study-refresh" && method === "POST") {
    const raw = req.cookies.get(STUDY_REFRESH_COOKIE)?.value;
    const rec = getValidRefreshRecord(raw);
    if (!rec) {
      const res = jsonError(401, "Research session expired");
      res.cookies.delete({ name: STUDY_REFRESH_COOKIE, path: COOKIE_PATH });
      return res;
    }
    const user = store.users.get(rec.userId);
    if (!user || !user.isActive || !user.isStudyGuest) {
      const res = jsonError(401, "Research session expired");
      res.cookies.delete({ name: STUDY_REFRESH_COOKIE, path: COOKIE_PATH });
      return res;
    }
    rec.revoked = true;
    return issueSessionResponse(req, user, true);
  }

  if (route === "/auth/study-logout" && method === "POST") {
    const raw = req.cookies.get(STUDY_REFRESH_COOKIE)?.value;
    const rec = getValidRefreshRecord(raw);
    if (rec) rec.revoked = true;
    const res = new NextResponse(null, { status: 204 });
    res.cookies.delete({ name: STUDY_REFRESH_COOKIE, path: COOKIE_PATH });
    return res;
  }

  if (route === "/auth/register" && method === "POST") {
    const body = await parseJson<{ email?: string; password?: string }>(req);
    const email = (body?.email || "").trim();
    const password = body?.password || "";
    if (!email || !email.includes("@")) return jsonError(422, "Invalid email address");
    const pwErr = validatePasswordStrength(password);
    if (pwErr) return jsonError(422, pwErr);
    if (findUserByEmail(email)) return jsonError(400, "Email already registered");

    const code = generateOtp6();
    const hasEmailProvider = Boolean(process.env.BREVO_API_KEY);
    const user: StoredUser = {
      id: newId(),
      email,
      hashedPassword: hashPassword(password),
      googleId: null,
      isActive: true,
      // When no transactional email service is configured in preview, activate immediately
      // while also issuing the code so verification remains consistent.
      isVerified: !hasEmailProvider,
      isStudyGuest: false,
      mfaEnabled: false,
      mfaSecret: null,
      mfaSecretPending: null,
      verificationCodeHash: sha256Hex(code),
      verificationCodeExpiresAt: Date.now() + CODE_EXPIRE_MS,
      verificationAttempts: 0,
      resetCodeHash: null,
      resetCodeExpiresAt: null,
      resetAttempts: 0,
      createdAt: new Date().toISOString(),
    };
    store.users.set(user.id, user);
    await sendCodeEmail(
      user.email,
      `${code} is your Twelve C verification code`,
      `<p>Your verification code is <strong>${code}</strong>.</p>`,
      "verification",
      code
    );
    return NextResponse.json(toUserOut(user), { status: 201 });
  }

  if (route === "/auth/verify-email" && method === "POST") {
    const genericError = "That code is incorrect or has expired. Request a new one and try again.";
    const body = await parseJson<{ email?: string; code?: string }>(req);
    const user = findUserByEmail(body?.email || "");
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
    if (sha256Hex(code) !== user.verificationCodeHash) {
      user.verificationAttempts += 1;
      return jsonError(400, genericError);
    }
    user.isVerified = true;
    user.verificationCodeHash = null;
    user.verificationCodeExpiresAt = null;
    user.verificationAttempts = 0;
    return NextResponse.json({ message: "Email verified. You can log in now." });
  }

  if (route === "/auth/resend-verification" && method === "POST") {
    const body = await parseJson<{ email?: string }>(req);
    const user = findUserByEmail(body?.email || "");
    if (user && !user.isVerified) {
      const code = generateOtp6();
      user.verificationCodeHash = sha256Hex(code);
      user.verificationCodeExpiresAt = Date.now() + CODE_EXPIRE_MS;
      user.verificationAttempts = 0;
      await sendCodeEmail(
        user.email,
        `${code} is your Twelve C verification code`,
        `<p>Your verification code is <strong>${code}</strong>.</p>`,
        "verification",
        code
      );
    }
    return NextResponse.json({
      message: "If that account exists and isn't verified yet, a new code is on its way.",
    });
  }

  if (route === "/auth/forgot-password" && method === "POST") {
    const body = await parseJson<{ email?: string }>(req);
    const user = findUserByEmail(body?.email || "");
    if (user && user.hashedPassword !== null) {
      const code = generateOtp6();
      user.resetCodeHash = sha256Hex(code);
      user.resetCodeExpiresAt = Date.now() + CODE_EXPIRE_MS;
      user.resetAttempts = 0;
      await sendCodeEmail(
        user.email,
        `${code} is your Twelve C password reset code`,
        `<p>Your password reset code is <strong>${code}</strong>.</p>`,
        "password reset",
        code
      );
    }
    return NextResponse.json({ message: "If that account exists, a password reset code is on its way." });
  }

  if (route === "/auth/reset-password" && method === "POST") {
    const genericError = "That code is incorrect or has expired. Request a new one and try again.";
    const body = await parseJson<{ email?: string; code?: string; new_password?: string }>(req);
    const user = findUserByEmail(body?.email || "");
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
    if (sha256Hex(code) !== user.resetCodeHash) {
      user.resetAttempts += 1;
      return jsonError(400, genericError);
    }
    user.hashedPassword = hashPassword(newPassword);
    user.resetCodeHash = null;
    user.resetCodeExpiresAt = null;
    user.resetAttempts = 0;
    revokeAllTokensForUser(user.id);
    return NextResponse.json({ message: "Password reset. You can log in with your new password now." });
  }

  if (route === "/auth/login" && method === "POST") {
    const body = await parseJson<{ email?: string; password?: string }>(req);
    const user = findUserByEmail(body?.email || "");
    if (!user || !user.hashedPassword || !verifyPassword(body?.password || "", user.hashedPassword)) {
      return jsonError(401, "Incorrect email or password");
    }
    if (!user.isVerified) {
      return jsonError(403, "Please verify your email before logging in");
    }
    if (user.mfaEnabled) {
      const mfaPendingToken = createJwt(user.id, "mfa_pending", 300);
      return NextResponse.json({ mfa_required: true, mfa_pending_token: mfaPendingToken });
    }
    return issueSessionResponse(req, user, false);
  }

  if (route === "/auth/mfa/login" && method === "POST") {
    const body = await parseJson<{ mfa_pending_token?: string; totp_code?: string }>(req);
    const userId = verifyJwt(body?.mfa_pending_token || "", "mfa_pending");
    if (!userId) return jsonError(401, "That code has expired, please log in again");
    const user = store.users.get(userId);
    if (!user || !user.mfaEnabled || !user.mfaSecret) {
      return jsonError(401, "That code has expired, please log in again");
    }
    if (!verifyTotpCode(user.mfaSecret, body?.totp_code || "")) {
      return jsonError(401, "Invalid authentication code");
    }
    return issueSessionResponse(req, user, false);
  }

  if (route === "/auth/refresh" && method === "POST") {
    const raw = req.cookies.get(REFRESH_COOKIE)?.value;
    const rec = getValidRefreshRecord(raw);
    if (!rec) {
      const res = jsonError(401, "Session expired, please log in again");
      res.cookies.delete({ name: REFRESH_COOKIE, path: COOKIE_PATH });
      return res;
    }
    const user = store.users.get(rec.userId);
    if (!user || !user.isActive) {
      const res = jsonError(401, "Session expired, please log in again");
      res.cookies.delete({ name: REFRESH_COOKIE, path: COOKIE_PATH });
      return res;
    }
    rec.revoked = true;
    return issueSessionResponse(req, user, false);
  }

  if (route === "/auth/logout" && method === "POST") {
    const raw = req.cookies.get(REFRESH_COOKIE)?.value;
    const rec = getValidRefreshRecord(raw);
    if (rec) rec.revoked = true;
    const res = new NextResponse(null, { status: 204 });
    res.cookies.delete({ name: REFRESH_COOKIE, path: COOKIE_PATH });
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
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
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
      let user = findUserByGoogleId(claims.sub) || findUserByEmail(claims.email);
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
          verificationCodeHash: null,
          verificationCodeExpiresAt: null,
          verificationAttempts: 0,
          resetCodeHash: null,
          resetCodeExpiresAt: null,
          resetAttempts: 0,
          createdAt: new Date().toISOString(),
        };
        store.users.set(user.id, user);
      } else if (!user.googleId) {
        user.googleId = claims.sub;
        user.isVerified = true;
      }
      if (user.mfaEnabled) {
        const mfaPendingToken = createJwt(user.id, "mfa_pending", 300);
        return NextResponse.json({ mfa_required: true, mfa_pending_token: mfaPendingToken });
      }
      return issueSessionResponse(req, user, false);
    } catch {
      return jsonError(401, "Invalid or expired Google credential");
    }
  }

  // --- Authenticated endpoints below ---
  const user = authenticate(req);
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
      if (!body?.totp_code || !verifyTotpCode(user.mfaSecret, body.totp_code)) {
        return jsonError(401, "Invalid authentication code");
      }
    }
    // Cascade delete user's businesses, calculations, assets, monthly income, tokens
    for (const [bId, b] of store.businesses.entries()) {
      if (b.userId === user.id) {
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
    revokeAllTokensForUser(user.id);
    store.users.delete(user.id);
    const res = new NextResponse(null, { status: 204 });
    res.cookies.delete({ name: REFRESH_COOKIE, path: COOKIE_PATH });
    return res;
  }

  if (route === "/auth/mfa/setup" && method === "POST") {
    if (user.isStudyGuest) {
      return jsonError(403, "Account security settings are not available in a research session");
    }
    const secret = generateTotpSecret();
    user.mfaSecretPending = secret;
    const uri = getProvisioningUri(secret, user.email);
    return NextResponse.json({
      provisioning_uri: uri,
      qr_code_data_uri: generateQrFallbackDataUri(uri),
      secret,
    });
  }

  if (route === "/auth/mfa/verify" && method === "POST") {
    if (user.isStudyGuest) {
      return jsonError(403, "Account security settings are not available in a research session");
    }
    if (!user.mfaSecretPending) return jsonError(400, "Start MFA setup first");
    const body = await parseJson<{ totp_code?: string }>(req);
    if (!verifyTotpCode(user.mfaSecretPending, body?.totp_code || "")) {
      return jsonError(401, "Invalid authentication code");
    }
    user.mfaSecret = user.mfaSecretPending;
    user.mfaSecretPending = null;
    user.mfaEnabled = true;
    return NextResponse.json({ mfa_enabled: true });
  }

  if (route === "/auth/mfa/disable" && method === "POST") {
    if (user.isStudyGuest) {
      return jsonError(403, "Account security settings are not available in a research session");
    }
    if (!user.mfaEnabled || !user.mfaSecret) return jsonError(400, "MFA is not enabled");
    const body = await parseJson<{ totp_code?: string }>(req);
    if (!verifyTotpCode(user.mfaSecret, body?.totp_code || "")) {
      return jsonError(401, "Invalid authentication code");
    }
    user.mfaEnabled = false;
    user.mfaSecret = null;
    return NextResponse.json({ mfa_enabled: false });
  }

  // --- Businesses ---
  if (route === "/businesses" && method === "GET") {
    const list = Array.from(store.businesses.values())
      .filter((b) => b.userId === user.id)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    return NextResponse.json(list);
  }

  if (route === "/businesses" && method === "POST") {
    const body = await parseJson<Partial<StoredBusiness>>(req);
    const name = (body?.name || "").trim();
    if (!name) return jsonError(422, "Business name is required");
    const rate = Number(body?.default_exchange_rate ?? 26.8);
    const taxRate = Number(body?.default_tax_rate ?? 0.25);
    const aidsRate = Number(body?.default_aids_levy_rate ?? 0.03);
    if (!(rate > 0)) return jsonError(422, "Exchange rate must be greater than zero");
    if (taxRate < 0 || taxRate > 1) return jsonError(422, "Tax rate must be between 0 and 1");
    if (aidsRate < 0 || aidsRate > 1) return jsonError(422, "AIDS levy rate must be between 0 and 1");

    const now = new Date().toISOString();
    const business: StoredBusiness = {
      id: newId(),
      userId: user.id,
      name,
      default_exchange_rate: rate,
      default_tax_rate: taxRate,
      default_aids_levy_rate: aidsRate,
      created_at: now,
      updated_at: now,
    };
    store.businesses.set(business.id, business);
    return NextResponse.json(business, { status: 201 });
  }

  if (segments[0] === "businesses" && segments[1]) {
    const businessId = segments[1];
    const business = getOwnedBusiness(user, businessId);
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
          if (!(body.default_exchange_rate > 0)) return jsonError(422, "Exchange rate must be > 0");
          business.default_exchange_rate = body.default_exchange_rate;
        }
        if (body?.default_tax_rate !== undefined) {
          business.default_tax_rate = body.default_tax_rate;
        }
        if (body?.default_aids_levy_rate !== undefined) {
          business.default_aids_levy_rate = body.default_aids_levy_rate;
        }
        business.updated_at = new Date().toISOString();
        return NextResponse.json(business);
      }
      if (method === "DELETE") {
        store.businesses.delete(businessId);
        for (const [cId, c] of store.calculations.entries()) {
          if (c.business_id === businessId) store.calculations.delete(cId);
        }
        for (const [aId, a] of store.assets.entries()) {
          if (a.business_id === businessId) store.assets.delete(aId);
        }
        for (const k of store.monthlyIncome.keys()) {
          if (k.startsWith(`${businessId}:`)) store.monthlyIncome.delete(k);
        }
        return new NextResponse(null, { status: 204 });
      }
    }

    // --- QPD Calculations ---
    if (segments[2] === "qpd-calculations") {
      if (segments.length === 3 && method === "GET") {
        const list = Array.from(store.calculations.values())
          .filter((c) => c.business_id === businessId)
          .sort((a, b) => {
            if (b.tax_year !== a.tax_year) return b.tax_year - a.tax_year;
            return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
          });
        return NextResponse.json(list);
      }

      if (segments.length === 3 && method === "POST") {
        const body = await parseJson<Record<string, unknown>>(req);
        if (!body) return jsonError(400, "Invalid JSON body");
        const taxYear = Number(body.tax_year) || new Date().getFullYear();
        const quarter = Number(body.quarter ?? 1);
        const quarterLabel = String(body.quarter_label || `Q${quarter}`).trim() || `Q${quarter}`;
        const usdSales = Number(body.usd_sales ?? 0);
        const zigSales = Number(body.zig_sales ?? 0);
        const exchangeRate =
          body.exchange_rate !== null && body.exchange_rate !== undefined
            ? Number(body.exchange_rate)
            : business.default_exchange_rate;
        const taxRate =
          body.tax_rate !== null && body.tax_rate !== undefined
            ? Number(body.tax_rate)
            : business.default_tax_rate;
        const aidsLevyRate =
          body.aids_levy_rate !== null && body.aids_levy_rate !== undefined
            ? Number(body.aids_levy_rate)
            : business.default_aids_levy_rate;

        // Auto-sum confirmed actual payments from prior quarters in this tax year
        let prevUsd = 0;
        let prevZig = 0;
        for (const c of store.calculations.values()) {
          if (c.business_id === businessId && c.tax_year === taxYear && c.quarter < quarter) {
            if (c.actual_usd_paid !== null) prevUsd += c.actual_usd_paid;
            if (c.actual_zig_paid !== null) prevZig += c.actual_zig_paid;
          }
        }
        if (body.previous_qpds_paid_usd !== null && body.previous_qpds_paid_usd !== undefined) {
          prevUsd = Number(body.previous_qpds_paid_usd);
        }
        if (body.previous_qpds_paid_zig !== null && body.previous_qpds_paid_zig !== undefined) {
          prevZig = Number(body.previous_qpds_paid_zig);
        }

        const engineInput = {
          usd_sales: usdSales,
          zig_sales: zigSales,
          tax_year: taxYear,
          usd_expenses: sanitizeExpenses(body.usd_expenses as Partial<CurrencyExpensesIn>),
          zig_expenses: sanitizeExpenses(body.zig_expenses as Partial<CurrencyExpensesIn>),
          exchange_rate: exchangeRate,
          tax_rate: taxRate,
          aids_levy_rate: aidsLevyRate,
          quarter,
          previous_qpds_paid_usd: prevUsd,
          previous_qpds_paid_zig: prevZig,
          assessed_loss_usd: Math.max(0, Number(body.assessed_loss_usd ?? 0)),
          assessed_loss_zig: Math.max(0, Number(body.assessed_loss_zig ?? 0)),
          withholding_credits_usd: Math.max(0, Number(body.withholding_credits_usd ?? 0)),
          withholding_credits_zig: Math.max(0, Number(body.withholding_credits_zig ?? 0)),
        };

        try {
          const result = calculateQpd(engineInput);
          const record: StoredCalculation = {
            id: newId(),
            business_id: businessId,
            tax_year: taxYear,
            quarter_label: quarterLabel,
            quarter,
            input_json: engineInput,
            result_json: result,
            actual_usd_paid: null,
            actual_zig_paid: null,
            payment_confirmed_at: null,
            created_at: new Date().toISOString(),
          };
          store.calculations.set(record.id, record);
          return NextResponse.json(record, { status: 201 });
        } catch (err) {
          return jsonError(422, err instanceof Error ? err.message : "Invalid calculation input");
        }
      }

      const calcId = segments[3];
      if (calcId) {
        const calc = store.calculations.get(calcId);
        if (!calc || calc.business_id !== businessId) return jsonError(404, "Calculation not found");

        if (segments.length === 4 && method === "GET") return NextResponse.json(calc);
        if (segments.length === 4 && method === "DELETE") {
          store.calculations.delete(calcId);
          return new NextResponse(null, { status: 204 });
        }
        if (segments.length === 5 && segments[4] === "confirm-payment" && method === "POST") {
          const body = await parseJson<{ actual_usd_paid?: number; actual_zig_paid?: number }>(req);
          const usd = Number(body?.actual_usd_paid ?? 0);
          const zig = Number(body?.actual_zig_paid ?? 0);
          if (usd < 0 || zig < 0) return jsonError(422, "Payment amounts cannot be negative");
          calc.actual_usd_paid = usd;
          calc.actual_zig_paid = zig;
          calc.payment_confirmed_at = new Date().toISOString();
          return NextResponse.json(calc);
        }
      }
    }

    // --- Capital Assets ---
    if (segments[2] === "assets") {
      if (segments.length === 3 && method === "GET") {
        const list = Array.from(store.assets.values())
          .filter((a) => a.business_id === businessId)
          .sort((a, b) => a.created_at.localeCompare(b.created_at));
        return NextResponse.json(list);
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
        const asset = {
          id: newId(),
          userId: user.id,
          business_id: businessId,
          description: desc,
          category,
          cost_usd: Math.max(0, Number(body?.cost_usd ?? 0)),
          cost_zig: Math.max(0, Number(body?.cost_zig ?? 0)),
          year_acquired: Number(body?.year_acquired ?? new Date().getFullYear()),
          elect_sia: Boolean(body?.elect_sia),
          created_at: new Date().toISOString(),
        };
        store.assets.set(asset.id, asset);
        return NextResponse.json(asset, { status: 201 });
      }

      if (segments.length === 4 && segments[3] === "allowance" && method === "GET") {
        const yearParam = req.nextUrl.searchParams.get("tax_year");
        const taxYear = yearParam ? parseInt(yearParam, 10) : new Date().getFullYear();
        let totalUsd = 0;
        let totalZig = 0;
        for (const a of store.assets.values()) {
          if (a.business_id === businessId) {
            totalUsd += computeCapitalAllowance(
              { category: a.category, cost: a.cost_usd, year_acquired: a.year_acquired, elect_sia: a.elect_sia },
              taxYear
            );
            totalZig += computeCapitalAllowance(
              { category: a.category, cost: a.cost_zig, year_acquired: a.year_acquired, elect_sia: a.elect_sia },
              taxYear
            );
          }
        }
        return NextResponse.json({
          tax_year: taxYear,
          total_allowance_usd: totalUsd,
          total_allowance_zig: totalZig,
        });
      }

      if (segments.length === 4 && method === "DELETE") {
        const asset = store.assets.get(segments[3]);
        if (!asset || asset.business_id !== businessId) return jsonError(404, "Asset not found");
        store.assets.delete(segments[3]);
        return new NextResponse(null, { status: 204 });
      }
    }

    // --- Monthly Income ---
    if (segments[2] === "monthly-income" && segments[3]) {
      const taxYear = parseInt(segments[3], 10);
      if (!Number.isFinite(taxYear)) return jsonError(422, "Invalid tax year");
      const key = `${businessId}:${taxYear}`;

      if (method === "GET") {
        return NextResponse.json(store.monthlyIncome.get(key) ?? []);
      }

      if (method === "PUT") {
        const body = await parseJson<{ entries?: MonthlyIncomeEntry[] }>(req);
        const incoming = body?.entries || [];
        const existing = new Map<number, MonthlyIncomeEntryOut>(
          (store.monthlyIncome.get(key) ?? []).map((e) => [e.month, e])
        );
        const now = new Date().toISOString();
        for (const entry of incoming) {
          if (entry.month < 1 || entry.month > 12) continue;
          const prev = existing.get(entry.month);
          existing.set(entry.month, {
            id: prev?.id ?? newId(),
            business_id: businessId,
            tax_year: taxYear,
            month: entry.month,
            usd_amount: Math.max(0, Number(entry.usd_amount) || 0),
            zig_amount: Math.max(0, Number(entry.zig_amount) || 0),
            is_estimate: Boolean(entry.is_estimate),
            updated_at: now,
          });
        }
        const sorted = Array.from(existing.values()).sort((a, b) => a.month - b.month);
        store.monthlyIncome.set(key, sorted);
        return NextResponse.json(sorted);
      }
    }

    // --- Compliance / Reconciliation ---
    if (segments[2] === "compliance" && method === "GET") {
      const yearParam = req.nextUrl.searchParams.get("tax_year");
      const taxYear = yearParam ? parseInt(yearParam, 10) : new Date().getFullYear();
      const rules = getTaxRules(taxYear);
      const latestByQuarter = getLatestByQuarter(businessId, taxYear);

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
        };
      });

      const calculatedQuarters = quarters.filter((q) => q.has_calculation).map((q) => q.quarter);
      const latestCalculatedQuarter =
        calculatedQuarters.length > 0 ? Math.max(...calculatedQuarters) : null;
      const quartersMissing = quarters.filter((q) => !q.has_calculation).map((q) => q.quarter);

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
        quarters,
      });
    }

    // --- Working Papers Exports ---
    if (segments[2] === "export" && method === "GET") {
      const yearParam = req.nextUrl.searchParams.get("tax_year");
      const taxYear = yearParam ? parseInt(yearParam, 10) : new Date().getFullYear();
      const latestByQuarter = getLatestByQuarter(businessId, taxYear);
      const exportData = buildQuarterExportData(latestByQuarter, taxYear);

      if (segments[3] === "pdf") {
        const pdfBytes = buildWorkingPapersPdf(business.name, taxYear, exportData);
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
        const xlsxBuf = buildWorkingPapersWorkbook(business.name, taxYear, exportData);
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

export async function GET(req: NextRequest, context: { params: { path: string[] } }) {
  return handleRequest(req, context.params.path ?? []);
}

export async function POST(req: NextRequest, context: { params: { path: string[] } }) {
  return handleRequest(req, context.params.path ?? []);
}

export async function PUT(req: NextRequest, context: { params: { path: string[] } }) {
  return handleRequest(req, context.params.path ?? []);
}

export async function PATCH(req: NextRequest, context: { params: { path: string[] } }) {
  return handleRequest(req, context.params.path ?? []);
}

export async function DELETE(req: NextRequest, context: { params: { path: string[] } }) {
  return handleRequest(req, context.params.path ?? []);
}
