import { Pool } from "pg";
import { PluginId, SpecialQpdCase, TaxpayerCategory } from "@/lib/types";
import {
  StoredAsset,
  StoredBusiness,
  StoredCalculation,
  StoredMonthlyEntry,
  StoredPluginLink,
  StoredRefreshToken,
  StoredUser,
} from "./store";

const PLACEHOLDER_HOSTS = new Set(["host", "your-host", "db_host", "placeholder", "example.com"]);

export class PgUnavailableError extends Error {
  constructor(message = "PostgreSQL database temporarily unavailable") {
    super(message);
    this.name = "PgUnavailableError";
  }
}

const globalForPg = globalThis as unknown as {
  __twelveCPgPool?: Pool;
  __twelveCPgSchemaReady?: Promise<boolean>;
};

export function normalizePgConnectionString(raw: string | undefined): string | null {
  const trimmed = (raw || "").trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(/^postgres(?:ql)?\+[a-z0-9_]+:\/\//i, "postgresql://");
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") return null;
    if (!parsed.hostname || PLACEHOLDER_HOSTS.has(parsed.hostname.toLowerCase())) {
      return null;
    }
    return normalized;
  } catch {
    return null;
  }
}

export function isPgEnabled(): boolean {
  return Boolean(normalizePgConnectionString(process.env.DATABASE_URL));
}

function getPool(): Pool {
  if (!globalForPg.__twelveCPgPool) {
    const connStr = normalizePgConnectionString(process.env.DATABASE_URL)!;
    const needsSsl =
      connStr.includes("sslmode=require") ||
      (!connStr.includes("localhost") && !connStr.includes("127.0.0.1"));
    globalForPg.__twelveCPgPool = new Pool({
      connectionString: connStr,
      max: 5,
      connectionTimeoutMillis: 4000,
      ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    });
  }
  return globalForPg.__twelveCPgPool;
}

export async function ensurePgSchema(): Promise<boolean> {
  if (!isPgEnabled()) return false;
  if (!globalForPg.__twelveCPgSchemaReady) {
    const pool = getPool();
    globalForPg.__twelveCPgSchemaReady = (async () => {
      try {
        await pool.query(`
        CREATE TABLE IF NOT EXISTS app_users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          hashed_password TEXT,
          google_id TEXT UNIQUE,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          is_verified BOOLEAN NOT NULL DEFAULT FALSE,
          is_study_guest BOOLEAN NOT NULL DEFAULT FALSE,
          mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
          mfa_secret TEXT,
          mfa_secret_pending TEXT,
          verification_code_hash TEXT,
          verification_code_expires_at BIGINT,
          verification_attempts INTEGER NOT NULL DEFAULT 0,
          reset_code_hash TEXT,
          reset_code_expires_at BIGINT,
          reset_attempts INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS app_refresh_tokens (
          token_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
          expires_at BIGINT NOT NULL,
          revoked BOOLEAN NOT NULL DEFAULT FALSE
        );

        CREATE TABLE IF NOT EXISTS app_businesses (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          default_exchange_rate DOUBLE PRECISION NOT NULL,
          default_tax_rate DOUBLE PRECISION NOT NULL,
          default_aids_levy_rate DOUBLE PRECISION NOT NULL,
          taxpayer_category TEXT NOT NULL DEFAULT 'company_or_trust',
          special_qpd_case TEXT NOT NULL DEFAULT 'standard',
          registered_with_zimra BOOLEAN NOT NULL DEFAULT TRUE,
          notice58_trade_type TEXT,
          years_in_operation INTEGER,
          manufacturing_export_percent DOUBLE PRECISION,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS taxpayer_category TEXT NOT NULL DEFAULT 'company_or_trust';
        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS special_qpd_case TEXT NOT NULL DEFAULT 'standard';
        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS registered_with_zimra BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS notice58_trade_type TEXT;
        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS years_in_operation INTEGER;
        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS manufacturing_export_percent DOUBLE PRECISION;

        CREATE TABLE IF NOT EXISTS app_qpd_calculations (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES app_businesses(id) ON DELETE CASCADE,
          tax_year INTEGER NOT NULL,
          quarter_label TEXT NOT NULL,
          quarter INTEGER NOT NULL,
          input_json JSONB NOT NULL,
          result_json JSONB NOT NULL,
          actual_usd_paid DOUBLE PRECISION,
          actual_zig_paid DOUBLE PRECISION,
          payment_confirmed_at TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS app_capital_assets (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
          business_id TEXT NOT NULL REFERENCES app_businesses(id) ON DELETE CASCADE,
          description TEXT NOT NULL,
          category TEXT NOT NULL,
          cost_usd DOUBLE PRECISION NOT NULL,
          cost_zig DOUBLE PRECISION NOT NULL,
          year_acquired INTEGER NOT NULL,
          elect_sia BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS app_monthly_income (
          id TEXT PRIMARY KEY,
          business_id TEXT NOT NULL REFERENCES app_businesses(id) ON DELETE CASCADE,
          tax_year INTEGER NOT NULL,
          month INTEGER NOT NULL,
          usd_amount DOUBLE PRECISION NOT NULL,
          zig_amount DOUBLE PRECISION NOT NULL,
          is_estimate BOOLEAN NOT NULL DEFAULT FALSE,
          updated_at TEXT NOT NULL,
          UNIQUE (business_id, tax_year, month)
        );

        CREATE TABLE IF NOT EXISTS app_plugin_links (
          user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
          plugin_id TEXT NOT NULL,
          enabled BOOLEAN NOT NULL DEFAULT FALSE,
          config JSONB NOT NULL DEFAULT '{}'::jsonb,
          last_sync JSONB,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (user_id, plugin_id)
        );

        CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(
          "[Twelve C] PostgreSQL unavailable; persistent API requests will be rejected until storage recovers:",
          msg
        );
        // Do not poison this warm serverless instance after one transient
        // connection failure. The next request should be allowed to retry.
        globalForPg.__twelveCPgSchemaReady = undefined;
        return false;
      }
    })();
  }
  return globalForPg.__twelveCPgSchemaReady;
}

function mapUserRow(r: Record<string, unknown>): StoredUser {
  return {
    id: String(r.id),
    email: String(r.email),
    hashedPassword: r.hashed_password ? String(r.hashed_password) : null,
    googleId: r.google_id ? String(r.google_id) : null,
    isActive: Boolean(r.is_active),
    isVerified: Boolean(r.is_verified),
    isStudyGuest: Boolean(r.is_study_guest),
    mfaEnabled: Boolean(r.mfa_enabled),
    mfaSecret: r.mfa_secret ? String(r.mfa_secret) : null,
    mfaSecretPending: r.mfa_secret_pending ? String(r.mfa_secret_pending) : null,
    verificationCodeHash: r.verification_code_hash ? String(r.verification_code_hash) : null,
    verificationCodeExpiresAt: r.verification_code_expires_at !== null ? Number(r.verification_code_expires_at) : null,
    verificationAttempts: Number(r.verification_attempts ?? 0),
    resetCodeHash: r.reset_code_hash ? String(r.reset_code_hash) : null,
    resetCodeExpiresAt: r.reset_code_expires_at !== null ? Number(r.reset_code_expires_at) : null,
    resetAttempts: Number(r.reset_attempts ?? 0),
    createdAt: String(r.created_at),
  };
}

function mapBusinessRow(r: Record<string, unknown>): StoredBusiness {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    name: String(r.name),
    default_exchange_rate: Number(r.default_exchange_rate),
    default_tax_rate: Number(r.default_tax_rate),
    default_aids_levy_rate: Number(r.default_aids_levy_rate),
    taxpayer_category: (r.taxpayer_category ? String(r.taxpayer_category) : "company_or_trust") as TaxpayerCategory,
    special_qpd_case: (r.special_qpd_case ? String(r.special_qpd_case) : "standard") as SpecialQpdCase,
    registered_with_zimra: r.registered_with_zimra !== undefined && r.registered_with_zimra !== null ? Boolean(r.registered_with_zimra) : true,
    notice58_trade_type: r.notice58_trade_type ? String(r.notice58_trade_type) : null,
    years_in_operation: r.years_in_operation !== undefined && r.years_in_operation !== null ? Number(r.years_in_operation) : null,
    manufacturing_export_percent: r.manufacturing_export_percent !== undefined && r.manufacturing_export_percent !== null ? Number(r.manufacturing_export_percent) : null,
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
}

function mapCalcRow(r: Record<string, unknown>): StoredCalculation {
  return {
    id: String(r.id),
    business_id: String(r.business_id),
    tax_year: Number(r.tax_year),
    quarter_label: String(r.quarter_label),
    quarter: Number(r.quarter),
    input_json: r.input_json as StoredCalculation["input_json"],
    result_json: r.result_json as StoredCalculation["result_json"],
    actual_usd_paid: r.actual_usd_paid !== null ? Number(r.actual_usd_paid) : null,
    actual_zig_paid: r.actual_zig_paid !== null ? Number(r.actual_zig_paid) : null,
    payment_confirmed_at: r.payment_confirmed_at ? String(r.payment_confirmed_at) : null,
    created_at: String(r.created_at),
  };
}

export async function pgGetUserById(id: string): Promise<StoredUser | null> {
  await ensurePgSchema();
  const res = await getPool().query("SELECT * FROM app_users WHERE id = $1 LIMIT 1", [id]);
  return res.rows[0] ? mapUserRow(res.rows[0]) : null;
}

export async function pgFindUserByEmail(email: string): Promise<StoredUser | null> {
  await ensurePgSchema();
  const res = await getPool().query("SELECT * FROM app_users WHERE LOWER(email) = LOWER($1) LIMIT 1", [email.trim()]);
  return res.rows[0] ? mapUserRow(res.rows[0]) : null;
}

export async function pgFindUserByGoogleId(googleId: string): Promise<StoredUser | null> {
  await ensurePgSchema();
  const res = await getPool().query("SELECT * FROM app_users WHERE google_id = $1 LIMIT 1", [googleId]);
  return res.rows[0] ? mapUserRow(res.rows[0]) : null;
}

export async function pgUpsertUser(u: StoredUser): Promise<void> {
  await ensurePgSchema();
  await getPool().query(
    `INSERT INTO app_users (
      id, email, hashed_password, google_id, is_active, is_verified, is_study_guest,
      mfa_enabled, mfa_secret, mfa_secret_pending,
      verification_code_hash, verification_code_expires_at, verification_attempts,
      reset_code_hash, reset_code_expires_at, reset_attempts, created_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
    ON CONFLICT (id) DO UPDATE SET
      email = EXCLUDED.email,
      hashed_password = EXCLUDED.hashed_password,
      google_id = EXCLUDED.google_id,
      is_active = EXCLUDED.is_active,
      is_verified = EXCLUDED.is_verified,
      mfa_enabled = EXCLUDED.mfa_enabled,
      mfa_secret = EXCLUDED.mfa_secret,
      mfa_secret_pending = EXCLUDED.mfa_secret_pending,
      verification_code_hash = EXCLUDED.verification_code_hash,
      verification_code_expires_at = EXCLUDED.verification_code_expires_at,
      verification_attempts = EXCLUDED.verification_attempts,
      reset_code_hash = EXCLUDED.reset_code_hash,
      reset_code_expires_at = EXCLUDED.reset_code_expires_at,
      reset_attempts = EXCLUDED.reset_attempts`,
    [
      u.id, u.email, u.hashedPassword, u.googleId, u.isActive, u.isVerified, u.isStudyGuest,
      u.mfaEnabled, u.mfaSecret, u.mfaSecretPending,
      u.verificationCodeHash, u.verificationCodeExpiresAt, u.verificationAttempts,
      u.resetCodeHash, u.resetCodeExpiresAt, u.resetAttempts, u.createdAt,
    ]
  );
}

export async function pgDeleteUser(id: string): Promise<void> {
  await ensurePgSchema();
  await getPool().query("DELETE FROM app_users WHERE id = $1", [id]);
}

export async function pgSaveRefreshToken(rec: StoredRefreshToken): Promise<void> {
  await ensurePgSchema();
  await getPool().query(
    `INSERT INTO app_refresh_tokens (token_hash, user_id, expires_at, revoked)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (token_hash) DO UPDATE SET revoked = EXCLUDED.revoked`,
    [rec.tokenHash, rec.userId, rec.expiresAt, rec.revoked]
  );
}

export async function pgGetRefreshToken(tokenHash: string): Promise<StoredRefreshToken | null> {
  await ensurePgSchema();
  const res = await getPool().query("SELECT * FROM app_refresh_tokens WHERE token_hash = $1 LIMIT 1", [tokenHash]);
  if (!res.rows[0]) return null;
  const r = res.rows[0];
  return {
    tokenHash: String(r.token_hash),
    userId: String(r.user_id),
    expiresAt: Number(r.expires_at),
    revoked: Boolean(r.revoked),
  };
}

export async function pgRevokeAllTokensForUser(userId: string): Promise<void> {
  await ensurePgSchema();
  await getPool().query("UPDATE app_refresh_tokens SET revoked = TRUE WHERE user_id = $1", [userId]);
}

export async function pgListBusinesses(userId: string): Promise<StoredBusiness[]> {
  await ensurePgSchema();
  const res = await getPool().query(
    "SELECT * FROM app_businesses WHERE user_id = $1 ORDER BY created_at ASC",
    [userId]
  );
  return res.rows.map(mapBusinessRow);
}

export async function pgGetOwnedBusiness(userId: string, businessId: string): Promise<StoredBusiness | null> {
  await ensurePgSchema();
  const res = await getPool().query(
    "SELECT * FROM app_businesses WHERE id = $1 AND user_id = $2 LIMIT 1",
    [businessId, userId]
  );
  return res.rows[0] ? mapBusinessRow(res.rows[0]) : null;
}

export async function pgUpsertBusiness(b: StoredBusiness): Promise<void> {
  await ensurePgSchema();
  await getPool().query(
    `INSERT INTO app_businesses (
       id, user_id, name, default_exchange_rate, default_tax_rate, default_aids_levy_rate,
       taxpayer_category, special_qpd_case, registered_with_zimra,
       notice58_trade_type, years_in_operation, manufacturing_export_percent,
       created_at, updated_at
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       default_exchange_rate = EXCLUDED.default_exchange_rate,
       default_tax_rate = EXCLUDED.default_tax_rate,
       default_aids_levy_rate = EXCLUDED.default_aids_levy_rate,
       taxpayer_category = EXCLUDED.taxpayer_category,
       special_qpd_case = EXCLUDED.special_qpd_case,
       registered_with_zimra = EXCLUDED.registered_with_zimra,
       notice58_trade_type = EXCLUDED.notice58_trade_type,
       years_in_operation = EXCLUDED.years_in_operation,
       manufacturing_export_percent = EXCLUDED.manufacturing_export_percent,
       updated_at = EXCLUDED.updated_at`,
    [
      b.id,
      b.userId,
      b.name,
      b.default_exchange_rate,
      b.default_tax_rate,
      b.default_aids_levy_rate,
      b.taxpayer_category,
      b.special_qpd_case,
      b.registered_with_zimra,
      b.notice58_trade_type,
      b.years_in_operation,
      b.manufacturing_export_percent,
      b.created_at,
      b.updated_at,
    ]
  );
}

export async function pgDeleteBusiness(userId: string, businessId: string): Promise<void> {
  await ensurePgSchema();
  await getPool().query("DELETE FROM app_businesses WHERE id = $1 AND user_id = $2", [businessId, userId]);
}

export async function pgListCalculations(businessId: string): Promise<StoredCalculation[]> {
  await ensurePgSchema();
  const res = await getPool().query(
    "SELECT * FROM app_qpd_calculations WHERE business_id = $1 ORDER BY tax_year DESC, created_at DESC",
    [businessId]
  );
  return res.rows.map(mapCalcRow);
}

export async function pgGetCalculation(businessId: string, calcId: string): Promise<StoredCalculation | null> {
  await ensurePgSchema();
  const res = await getPool().query(
    "SELECT * FROM app_qpd_calculations WHERE id = $1 AND business_id = $2 LIMIT 1",
    [calcId, businessId]
  );
  return res.rows[0] ? mapCalcRow(res.rows[0]) : null;
}

export async function pgInsertCalculation(c: StoredCalculation): Promise<void> {
  await ensurePgSchema();
  await getPool().query(
    `INSERT INTO app_qpd_calculations (
      id, business_id, tax_year, quarter_label, quarter, input_json, result_json,
      actual_usd_paid, actual_zig_paid, payment_confirmed_at, created_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      c.id, c.business_id, c.tax_year, c.quarter_label, c.quarter,
      JSON.stringify(c.input_json), JSON.stringify(c.result_json),
      c.actual_usd_paid, c.actual_zig_paid, c.payment_confirmed_at, c.created_at,
    ]
  );
}

export async function pgConfirmCalculationPayment(
  businessId: string,
  calcId: string,
  usd: number,
  zig: number,
  confirmedAt: string
): Promise<StoredCalculation | null> {
  await ensurePgSchema();
  const res = await getPool().query(
    `UPDATE app_qpd_calculations
     SET actual_usd_paid = $1, actual_zig_paid = $2, payment_confirmed_at = $3
     WHERE id = $4 AND business_id = $5
     RETURNING *`,
    [usd, zig, confirmedAt, calcId, businessId]
  );
  return res.rows[0] ? mapCalcRow(res.rows[0]) : null;
}

export async function pgDeleteCalculation(businessId: string, calcId: string): Promise<void> {
  await ensurePgSchema();
  await getPool().query("DELETE FROM app_qpd_calculations WHERE id = $1 AND business_id = $2", [calcId, businessId]);
}

export async function pgListAssets(businessId: string): Promise<StoredAsset[]> {
  await ensurePgSchema();
  const res = await getPool().query(
    "SELECT * FROM app_capital_assets WHERE business_id = $1 ORDER BY created_at ASC",
    [businessId]
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    business_id: String(r.business_id),
    description: String(r.description),
    category: r.category as StoredAsset["category"],
    cost_usd: Number(r.cost_usd),
    cost_zig: Number(r.cost_zig),
    year_acquired: Number(r.year_acquired),
    elect_sia: Boolean(r.elect_sia),
    created_at: String(r.created_at),
  }));
}

export async function pgInsertAsset(a: StoredAsset): Promise<void> {
  await ensurePgSchema();
  await getPool().query(
    `INSERT INTO app_capital_assets (id, user_id, business_id, description, category, cost_usd, cost_zig, year_acquired, elect_sia, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [a.id, a.userId, a.business_id, a.description, a.category, a.cost_usd, a.cost_zig, a.year_acquired, a.elect_sia, a.created_at]
  );
}

export async function pgDeleteAsset(businessId: string, assetId: string): Promise<boolean> {
  await ensurePgSchema();
  const res = await getPool().query("DELETE FROM app_capital_assets WHERE id = $1 AND business_id = $2", [assetId, businessId]);
  return (res.rowCount ?? 0) > 0;
}

export async function pgGetMonthlyIncome(businessId: string, taxYear: number): Promise<StoredMonthlyEntry[]> {
  await ensurePgSchema();
  const res = await getPool().query(
    "SELECT * FROM app_monthly_income WHERE business_id = $1 AND tax_year = $2 ORDER BY month ASC",
    [businessId, taxYear]
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    business_id: String(r.business_id),
    tax_year: Number(r.tax_year),
    month: Number(r.month),
    usd_amount: Number(r.usd_amount),
    zig_amount: Number(r.zig_amount),
    is_estimate: Boolean(r.is_estimate),
    updated_at: String(r.updated_at),
  }));
}

export async function pgSaveMonthlyIncome(entries: StoredMonthlyEntry[]): Promise<void> {
  await ensurePgSchema();
  const pool = getPool();
  for (const e of entries) {
    await pool.query(
      `INSERT INTO app_monthly_income (id, business_id, tax_year, month, usd_amount, zig_amount, is_estimate, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (business_id, tax_year, month) DO UPDATE SET
         usd_amount = EXCLUDED.usd_amount,
         zig_amount = EXCLUDED.zig_amount,
         is_estimate = EXCLUDED.is_estimate,
         updated_at = EXCLUDED.updated_at`,
      [e.id, e.business_id, e.tax_year, e.month, e.usd_amount, e.zig_amount, e.is_estimate, e.updated_at]
    );
  }
}

export async function pgGetPluginLink(userId: string, pluginId: PluginId): Promise<StoredPluginLink | null> {
  await ensurePgSchema();
  const res = await getPool().query(
    "SELECT * FROM app_plugin_links WHERE user_id = $1 AND plugin_id = $2 LIMIT 1",
    [userId, pluginId]
  );
  if (!res.rows[0]) return null;
  const r = res.rows[0];
  return {
    userId: String(r.user_id),
    pluginId: r.plugin_id as PluginId,
    enabled: Boolean(r.enabled),
    config: (r.config || {}) as StoredPluginLink["config"],
    lastSync: (r.last_sync || null) as StoredPluginLink["lastSync"],
    updatedAt: String(r.updated_at),
  };
}

export async function pgUpsertPluginLink(link: StoredPluginLink): Promise<void> {
  await ensurePgSchema();
  await getPool().query(
    `INSERT INTO app_plugin_links (user_id, plugin_id, enabled, config, last_sync, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (user_id, plugin_id) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       config = EXCLUDED.config,
       last_sync = EXCLUDED.last_sync,
       updated_at = EXCLUDED.updated_at`,
    [
      link.userId,
      link.pluginId,
      link.enabled,
      JSON.stringify(link.config),
      link.lastSync ? JSON.stringify(link.lastSync) : null,
      link.updatedAt,
    ]
  );
}

export async function pgGetOrCreateSetting(key: string, createValue: () => string): Promise<string> {
  await ensurePgSchema();
  const pool = getPool();
  const existing = await pool.query("SELECT value FROM app_settings WHERE key = $1 LIMIT 1", [key]);
  if (existing.rows[0]?.value) {
    return String(existing.rows[0].value);
  }
  const initialValue = createValue();
  const now = new Date().toISOString();
  await pool.query(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES ($1, $2, $3)
     ON CONFLICT (key) DO NOTHING`,
    [key, initialValue, now]
  );
  const res = await pool.query("SELECT value FROM app_settings WHERE key = $1 LIMIT 1", [key]);
  return res.rows[0]?.value ? String(res.rows[0].value) : initialValue;
}
