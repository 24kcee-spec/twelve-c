import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import {
  decryptMfaSecret,
  encryptMfaSecret,
  generateTotpSecret,
  hmacOtpHex,
  verifyJwtClaims,
  verifyOtpHmac,
  verifyTotpCodeWithStep,
  createJwt,
} from "./auth";
import { isRenderDeployAuthorized, validatePublicHttpsUrl } from "./plugins";
import { encodeQrMatrix, encodeQrSvgDataUri } from "./qrCode";

function generateTotpForSecret(secret: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const counter = Math.floor(Date.now() / 1000 / 30);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", Buffer.from(bytes)).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

describe("Stage 1 security hardening helpers", () => {
  it("generates standards-compliant QR finder patterns and SVG data URIs", () => {
    const uri = "otpauth://totp/Twelve%20C:taxpayer%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Twelve%20C";
    const grid = encodeQrMatrix(uri);
    assert.ok(grid.length >= 21 && (grid.length - 17) % 4 === 0);
    assert.equal(grid.length, grid[0].length);

    // Top-left 7x7 finder pattern border and core
    for (let i = 0; i < 7; i++) {
      assert.equal(grid[0][i], 1);
      assert.equal(grid[6][i], 1);
      assert.equal(grid[i][0], 1);
      assert.equal(grid[i][6], 1);
    }
    assert.equal(grid[3][3], 1);
    assert.equal(grid[1][1], 0);

    const dataUri = encodeQrSvgDataUri(uri);
    assert.ok(dataUri.startsWith("data:image/svg+xml;base64,"));
    const decodedSvg = Buffer.from(dataUri.split(",")[1], "base64").toString("utf8");
    assert.ok(decodedSvg.includes("<svg") && decodedSvg.includes("<path"));
  });

  it("encrypts and decrypts MFA secrets with AES-256-GCM", () => {
    const secret = generateTotpSecret();
    const jwtSecret = "unit-test-jwt-secret-key";
    const encrypted = encryptMfaSecret(secret, jwtSecret);
    assert.ok(encrypted.startsWith("enc:v1:"));
    assert.notEqual(encrypted, secret);
    assert.equal(decryptMfaSecret(encrypted, jwtSecret), secret);
    assert.throws(() => decryptMfaSecret(encrypted, "wrong-jwt-secret"));
    // Legacy plaintext fallback still readable during rollout
    assert.equal(decryptMfaSecret(secret, jwtSecret), secret);
  });

  it("signs OTP codes with HMAC and rejects mismatched secrets", () => {
    const jwtSecret = "otp-hmac-secret";
    const digest = hmacOtpHex("482910", jwtSecret);
    assert.equal(verifyOtpHmac("482910", digest, jwtSecret), true);
    assert.equal(verifyOtpHmac("482910", digest, "different-secret"), false);
    assert.equal(verifyOtpHmac("000000", digest, jwtSecret), false);
  });

  it("rejects replayed TOTP steps once a step is recorded", () => {
    const secret = generateTotpSecret();
    const code = generateTotpForSecret(secret);
    const firstStep = verifyTotpCodeWithStep(secret, code, null);
    assert.notEqual(firstStep, null);
    assert.equal(verifyTotpCodeWithStep(secret, code, firstStep), null);
  });

  it("extracts jti from mfa_pending JWT claims for one-time challenge consumption", () => {
    const token = createJwt("user-1", "mfa_pending", 300, "jwt-secret-1");
    const claims = verifyJwtClaims(token, "mfa_pending", "jwt-secret-1");
    assert.ok(claims);
    assert.equal(claims?.sub, "user-1");
    assert.ok(claims?.jti && claims.jti.length >= 16);
  });

  it("enforces admin allowlist for Render deploys and blocks IPv4-mapped IPv6 SSRF", () => {
    const prev = process.env.RENDER_DEPLOY_ADMIN_EMAILS;
    try {
      process.env.RENDER_DEPLOY_ADMIN_EMAILS = "ops@twelvec.co.zw, admin@example.com ";
      assert.equal(isRenderDeployAuthorized("OPS@twelvec.co.zw"), true);
      assert.equal(isRenderDeployAuthorized("student@example.com"), false);
      assert.equal(isRenderDeployAuthorized(null), false);
    } finally {
      if (prev === undefined) delete process.env.RENDER_DEPLOY_ADMIN_EMAILS;
      else process.env.RENDER_DEPLOY_ADMIN_EMAILS = prev;
    }

    assert.equal(validatePublicHttpsUrl("https://www.rbz.co.zw/stats").ok, true);
    assert.equal(validatePublicHttpsUrl("https://[::ffff:127.0.0.1]/admin").ok, false);
    assert.equal(validatePublicHttpsUrl("https://169.254.169.254/latest/meta-data").ok, false);
    assert.equal(validatePublicHttpsUrl("http://www.rbz.co.zw").ok, false);
  });
});
