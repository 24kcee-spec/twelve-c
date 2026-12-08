import crypto from "crypto";
import { ensurePgSchema, pgGetOrCreateSetting } from "./pgAdapter";
import { encodeQrSvgDataUri } from "./qrCode";

const globalForAuth = globalThis as unknown as {
  __twelveCJwtSecret?: string;
  __twelveCJwtSecretPromise?: Promise<string>;
};

function getSyncFallbackSecret(): string {
  if (process.env.JWT_SECRET_KEY) return process.env.JWT_SECRET_KEY;
  if (process.env.NODE_ENV === "production") {
    throw new Error("Production JWT signing requires JWT_SECRET_KEY or a persistent PostgreSQL DATABASE_URL.");
  }
  return (globalForAuth.__twelveCJwtSecret ??= crypto.randomBytes(32).toString("hex"));
}

export async function getJwtSecret(): Promise<string> {
  if (process.env.JWT_SECRET_KEY) {
    return process.env.JWT_SECRET_KEY;
  }
  if (globalForAuth.__twelveCJwtSecret) {
    return globalForAuth.__twelveCJwtSecret;
  }
  if (!globalForAuth.__twelveCJwtSecretPromise) {
    globalForAuth.__twelveCJwtSecretPromise = (async () => {
      try {
        if (await ensurePgSchema()) {
          const persisted = await pgGetOrCreateSetting("jwt_secret", () =>
            crypto.randomBytes(32).toString("hex")
          );
          globalForAuth.__twelveCJwtSecret = persisted;
          return persisted;
        }
      } catch (err) {
        if (process.env.NODE_ENV === "production") throw err;
      }
      if (process.env.NODE_ENV === "production") {
        throw new Error("Production JWT signing requires JWT_SECRET_KEY or a persistent PostgreSQL DATABASE_URL.");
      }
      return (globalForAuth.__twelveCJwtSecret ??= crypto.randomBytes(32).toString("hex"));
    })().finally(() => {
      globalForAuth.__twelveCJwtSecretPromise = undefined;
    });
  }
  return globalForAuth.__twelveCJwtSecretPromise;
}

export type TokenType = "access" | "refresh" | "mfa_pending";

function b64urlEncode(buf: Buffer | string): string {
  const raw = typeof buf === "string" ? Buffer.from(buf, "utf8") : buf;
  return raw.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function b64urlDecode(str: string): Buffer {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, "base64");
}

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(plain, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plain: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hexHash] = parts;
  const derived = crypto.scryptSync(plain, salt, 64);
  const target = Buffer.from(hexHash, "hex");
  if (derived.length !== target.length) return false;
  return crypto.timingSafeEqual(derived, target);
}

export function createJwt(
  subject: string,
  type: TokenType,
  expiresInSeconds: number,
  secretOverride?: string
): string {
  const secret = secretOverride || getSyncFallbackSecret();
  const now = Math.floor(Date.now() / 1000);
  const header = b64urlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64urlEncode(
    JSON.stringify({
      sub: subject,
      type,
      iat: now,
      exp: now + expiresInSeconds,
      jti: crypto.randomUUID(),
    })
  );
  const sig = b64urlEncode(
    crypto.createHmac("sha256", secret).update(`${header}.${payload}`).digest()
  );
  return `${header}.${payload}.${sig}`;
}

export interface JwtClaims {
  sub: string;
  jti?: string;
  exp?: number;
}

export function verifyJwtClaims(
  token: string,
  expectedType: TokenType,
  secretOverride?: string
): JwtClaims | null {
  const secret = secretOverride || getSyncFallbackSecret();
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const expectedSig = b64urlEncode(
    crypto.createHmac("sha256", secret).update(`${header}.${payload}`).digest()
  );
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(b64urlDecode(payload).toString("utf8")) as {
      sub?: string;
      type?: string;
      exp?: number;
      jti?: string;
    };
    if (parsed.type !== expectedType || !parsed.sub) return null;
    if (typeof parsed.exp === "number" && parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return {
      sub: parsed.sub,
      jti: typeof parsed.jti === "string" ? parsed.jti : undefined,
      exp: typeof parsed.exp === "number" ? parsed.exp : undefined,
    };
  } catch {
    return null;
  }
}

export function verifyJwt(
  token: string,
  expectedType: TokenType,
  secretOverride?: string
): string | null {
  return verifyJwtClaims(token, expectedType, secretOverride)?.sub ?? null;
}

export function generateOtp6(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function hmacOtpHex(code: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`twelvec-otp:${code}`, "utf8")
    .digest("hex");
}

export function verifyOtpHmac(code: string, storedHash: string, secret: string): boolean {
  const expected = Buffer.from(hmacOtpHex(code, secret), "utf8");
  const actual = Buffer.from(storedHash, "utf8");
  if (expected.length === actual.length && crypto.timingSafeEqual(expected, actual)) {
    return true;
  }
  const legacy = Buffer.from(sha256Hex(code), "utf8");
  return legacy.length === actual.length && crypto.timingSafeEqual(legacy, actual);
}

function deriveMfaAesKey(jwtSecret: string): Buffer {
  const rawKey = (process.env.MFA_ENCRYPTION_KEY || "").trim();
  const ikm = rawKey || jwtSecret;
  return crypto
    .createHmac("sha256", "twelvec-mfa-aes256-v1")
    .update(ikm, "utf8")
    .digest();
}

export function encryptMfaSecret(secret: string, jwtSecret: string): string {
  const key = deriveMfaAesKey(jwtSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${enc.toString("base64url")}`;
}

export function decryptMfaSecret(stored: string, jwtSecret: string): string {
  if (!stored.startsWith("enc:v1:")) {
    return stored;
  }
  const parts = stored.split(":");
  if (parts.length !== 5) {
    throw new Error("Invalid encrypted MFA secret format");
  }
  const [, , ivB64, tagB64, dataB64] = parts;
  const key = deriveMfaAesKey(jwtSecret);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const dec = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]);
  return dec.toString("utf8");
}

// --- RFC 6238 TOTP (Base32 secret + 30s HMAC-SHA1) ---
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function generateTotpSecret(length = 32): string {
  const bytes = crypto.randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += BASE32_ALPHABET[bytes[i] % 32];
  }
  return out;
}

function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    value = (value << 5) | BASE32_ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function totpAtCounter(secret: string, counter: number): string {
  const key = base32Decode(secret);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

export function verifyTotpCodeWithStep(
  secret: string,
  code: string,
  lastUsedStep: number | null = null
): number | null {
  const clean = code.trim();
  if (!/^\d{6}$/.test(clean)) return null;
  const currentStep = Math.floor(Date.now() / 1000 / 30);
  const cleanBuf = Buffer.from(clean, "utf8");
  for (let delta = -1; delta <= 1; delta++) {
    const step = currentStep + delta;
    const expectedBuf = Buffer.from(totpAtCounter(secret, step), "utf8");
    if (expectedBuf.length === cleanBuf.length && crypto.timingSafeEqual(expectedBuf, cleanBuf)) {
      if (lastUsedStep !== null && step <= lastUsedStep) {
        return null;
      }
      return step;
    }
  }
  return null;
}

export function verifyTotpCode(secret: string, code: string): boolean {
  return verifyTotpCodeWithStep(secret, code) !== null;
}

export function getProvisioningUri(secret: string, email: string): string {
  const issuer = process.env.MFA_ISSUER_NAME || "ZIMRA QPD Calculator";
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;
}

export function generateQrCodeDataUri(provisioningUri: string): string {
  return encodeQrSvgDataUri(provisioningUri);
}

export function generateQrFallbackDataUri(provisioningUri: string): string {
  return encodeQrSvgDataUri(provisioningUri);
}

export async function sendCodeEmail(
  toEmail: string,
  subject: string,
  html: string,
  logContext: string
): Promise<{ ok: boolean; status?: number }> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) {
    console.warn(`[Twelve C] BREVO_API_KEY not set — skipping ${logContext} email dispatch.`);
    return { ok: true };
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": apiKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          sender: {
            name: process.env.BREVO_SENDER_NAME || "Twelve C",
            email: process.env.BREVO_SENDER_EMAIL || "onboarding@example.com",
          },
          to: [{ email: toEmail }],
          subject,
          htmlContent: html,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        return { ok: true, status: res.status };
      }
      console.error(
        `[Twelve C] Brevo returned HTTP ${res.status} sending ${logContext} email (attempt ${attempt + 1})`
      );
      if (res.status < 500) {
        return { ok: false, status: res.status };
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : "Error";
      console.error(
        `[Twelve C] Network error sending ${logContext} email (attempt ${attempt + 1}): ${name}`
      );
    }
  }
  return { ok: false };
}
