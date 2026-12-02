import crypto from "crypto";
import { ensurePgSchema, pgGetOrCreateSetting } from "./pgAdapter";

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
        // Local development may use an in-memory secret when PostgreSQL is absent.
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

export function verifyJwt(
  token: string,
  expectedType: TokenType,
  secretOverride?: string
): string | null {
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
    };
    if (parsed.type !== expectedType || !parsed.sub) return null;
    if (typeof parsed.exp === "number" && parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed.sub;
  } catch {
    return null;
  }
}

export function generateOtp6(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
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

export function verifyTotpCode(secret: string, code: string): boolean {
  const clean = code.trim();
  if (!/^\d{6}$/.test(clean)) return false;
  const step = Math.floor(Date.now() / 1000 / 30);
  for (let delta = -1; delta <= 1; delta++) {
    if (totpAtCounter(secret, step + delta) === clean) return true;
  }
  return false;
}

export function getProvisioningUri(secret: string, email: string): string {
  const issuer = process.env.MFA_ISSUER_NAME || "ZIMRA QPD Calculator";
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;
}

export function generateQrFallbackDataUri(provisioningUri: string): string {
  // Deterministic visual SVG badge for the provisioning URI alongside the manual key.
  const hash = sha256Hex(provisioningUri);
  const size = 21;
  const cells: string[] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const inTopLeft = r < 7 && c < 7;
      const inTopRight = r < 7 && c >= size - 7;
      const inBottomLeft = r >= size - 7 && c < 7;
      let dark = false;
      if (inTopLeft || inTopRight || inBottomLeft) {
        const lr = r >= size - 7 ? r - (size - 7) : r;
        const lc = c >= size - 7 ? c - (size - 7) : c;
        dark =
          lr === 0 ||
          lr === 6 ||
          lc === 0 ||
          lc === 6 ||
          (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4);
      } else {
        const idx = (r * size + c) % hash.length;
        dark = parseInt(hash[idx], 16) % 2 === 0;
      }
      if (dark) {
        cells.push(`<rect x="${c + 2}" y="${r + 2}" width="1" height="1" fill="#1F1A17"/>`);
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 25 25"><rect width="25" height="25" fill="#FDFAF2"/>${cells.join("")}</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

export async function sendCodeEmail(
  toEmail: string,
  subject: string,
  html: string,
  logContext: string,
  code: string
): Promise<void> {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) {
    console.warn(`[Twelve C] BREVO_API_KEY not set — ${logContext} code for ${toEmail}: ${code}`);
    return;
  }
  try {
    await fetch("https://api.brevo.com/v3/smtp/email", {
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
    });
  } catch (err) {
    console.error(`[Twelve C] Failed to send ${logContext} email to ${toEmail}`, err);
  }
}
