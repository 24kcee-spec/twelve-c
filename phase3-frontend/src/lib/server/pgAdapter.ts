import crypto from "crypto";
import { Pool, PoolClient } from "pg";
import { CalculationStatus, PluginId, SpecialQpdCase, TaxpayerCategory } from "@/lib/types";
import {
  StoredAsset,
  StoredBusiness,
  StoredCalculation,
  StoredMonthlyEntry,
  StoredPayment,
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

function resolvePgSslConfig(connStr: string): false | { rejectUnauthorized: boolean; ca?: string } {
  const sslMode = (() => {
    try {
      return new URL(connStr).searchParams.get("sslmode")?.toLowerCase() || (process.env.PGSSLMODE || "").toLowerCase();
    } catch {
      return (process.env.PGSSLMODE || "").toLowerCase();
    }
  })();

  if (sslMode === "disable") return false;

  const isLocal = connStr.includes("localhost") || connStr.includes("127.0.0.1");
  const wantsSsl =
    sslMode === "require" ||
    sslMode === "verify-ca" ||
    sslMode === "verify-full" ||
    sslMode === "no-verify" ||
    !isLocal;

  if (!wantsSsl) return false;

  const ca = process.env.DATABASE_SSL_CA?.replace(/\\n/g, "\n");
  const allowUnverified =
    process.env.DATABASE_SSL_INSECURE === "true" || sslMode === "no-verify";

  return {
    rejectUnauthorized: !allowUnverified,
    ...(ca ? { ca } : {}),
  };
}

function getPool(): Pool {
  if (!globalForPg.__twelveCPgPool) {
    const connStr = normalizePgConnectionString(process.env.DATABASE_URL)!;
    const ssl = resolvePgSslConfig(connStr);
    const maxPool = Math.min(20, Math.max(1, Number(process.env.PG_POOL_MAX) || 5));
    globalForPg.__twelveCPgPool = new Pool({
      connectionString: connStr,
      max: maxPool,
      idleTimeoutMillis: 15000,
      connectionTimeoutMillis: 5000,
      ...(ssl !== false ? { ssl } : {}),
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
          mfa_last_totp_step BIGINT,
          verification_code_hash TEXT,
          verification_code_expires_at BIGINT,
          verification_attempts INTEGER NOT NULL DEFAULT 0,
          reset_code_hash TEXT,
          reset_code_expires_at BIGINT,
          reset_attempts INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        ALTER TABLE app_users ADD COLUMN IF NOT EXISTS mfa_last_totp_step BIGINT;

        CREATE TABLE IF NOT EXISTS app_refresh_tokens (
          token_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
          expires_at BIGINT NOT NULL,
          revoked BOOLEAN NOT NULL DEFAULT FALSE,
          rotated_at BIGINT
        );

        ALTER TABLE app_refresh_tokens ADD COLUMN IF NOT EXISTS rotated_at BIGINT;

        CREATE TABLE IF NOT EXISTS app_mfa_challenges (
          jti TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          expires_at BIGINT NOT NULL,
          consumed_at BIGINT NOT NULL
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
          wp_firm_name TEXT,
          wp_tin_number TEXT,
          wp_client_ref TEXT,
          wp_prepared_by TEXT,
          wp_reviewed_by TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS taxpayer_category TEXT NOT NULL DEFAULT 'company_or_trust';
        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS special_qpd_case TEXT NOT NULL DEFAULT 'standard';
        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS registered_with_zimra BOOLEAN NOT NULL DEFAULT TRUE;
        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS notice58_trade_type TEXT;
        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS years_in_operation INTEGER;
        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS manufacturing_export_percent DOUBLE PRECISION;
        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS wp_firm_name TEXT;
        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS wp_tin_number TEXT;
        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS wp_client_ref TEXT;
        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS wp_prepared_by TEXT;
        ALTER TABLE app_businesses ADD COLUMN IF NOT EXISTS wp_reviewed_by TEXT;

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
          status TEXT NOT NULL DEFAULT 'active',
          superseded_by_id TEXT,
          voided_at TEXT,
          created_at TEXT NOT NULL
        );

        ALTER TABLE app_qpd_calculations ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
        ALTER TABLE app_qpd_calculations ADD COLUMN IF NOT EXISTS superseded_by_id TEXT;
        ALTER TABLE app_qpd_calculations ADD COLUMN IF NOT EXISTS voided_at TEXT;

        WITH ranked_active AS (
          SELECT
            id,
            FIRST_VALUE(id) OVER (
              PARTITION BY business_id, tax_year, quarter
              ORDER BY created_at DESC, id DESC
            ) AS winner_id,
            ROW_NUMBER() OVER (
              PARTITION BY business_id, tax_year, quarter
              ORDER BY created_at DESC, id DESC
            ) AS rn
          FROM app_qpd_calculations
          WHERE status = 'active'
        )
        UPDATE app_qpd_calculations c
        SET status = 'superseded',
            superseded_by_id = COALESCE(c.superseded_by_id, r.winner_id)
        FROM ranked_active r
        WHERE c.id = r.id AND r.rn > 1;

        CREATE INDEX IF NOT EXISTS ix_app_qpd_biz_yr_qtr_created
          ON app_qpd_calculations (business_id, tax_year, quarter, created_at);

        CREATE UNIQUE INDEX IF NOT EXISTS uq_app_qpd_one_active_per_quarter
          ON app_qpd_calculations (business_id, tax_year, quarter)
          WHERE status = 'active';

        CREATE TABLE IF NOT EXISTS app_qpd_payments (
          id TEXT PRIMARY KEY,
          calculation_id TEXT NOT NULL REFERENCES app_qpd_calculations(id) ON DELETE CASCADE,
          business_id TEXT NOT NULL REFERENCES app_businesses(id) ON DELETE CASCADE,
          payment_date TEXT NOT NULL,
          currency TEXT NOT NULL,
          amount DOUBLE PRECISION NOT NULL,
          reference TEXT,
          evidence_reference TEXT,
          is_reversal BOOLEAN NOT NULL DEFAULT FALSE,
          idempotency_key TEXT,
          source_payment_id TEXT REFERENCES app_qpd_payments(id) ON DELETE SET NULL,
          is_date_inferred BOOLEAN NOT NULL DEFAULT FALSE,
          created_by TEXT,
          created_at TEXT NOT NULL
        );

        ALTER TABLE app_qpd_payments ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
        ALTER TABLE app_qpd_payments ADD COLUMN IF NOT EXISTS source_payment_id TEXT REFERENCES app_qpd_payments(id) ON DELETE SET NULL;
        ALTER TABLE app_qpd_payments ADD COLUMN IF NOT EXISTS is_date_inferred BOOLEAN NOT NULL DEFAULT FALSE;

        CREATE INDEX IF NOT EXISTS ix_app_qpd_payments_calc
          ON app_qpd_payments (calculation_id);
        CREATE INDEX IF NOT EXISTS ix_app_qpd_payments_biz_date
          ON app_qpd_payments (business_id, payment_date);
        CREATE UNIQUE INDEX IF NOT EXISTS uq_app_qpd_payments_calc_idempotency
          ON app_qpd_payments (calculation_id, idempotency_key)
          WHERE idempotency_key IS NOT NULL;

        INSERT INTO app_qpd_payments (
          id, calculation_id, business_id, payment_date, currency, amount,
          reference, evidence_reference, is_reversal, is_date_inferred, created_by, created_at
        )
        SELECT
          c.id || '-usd-migrated',
          c.id,
          c.business_id,
          SUBSTRING(COALESCE(c.payment_confirmed_at, c.created_at) FROM 1 FOR 10),
          'USD',
          c.actual_usd_paid,
          'Migrated confirmed payment',
          NULL,
          FALSE,
          TRUE,
          NULL,
          COALESCE(c.payment_confirmed_at, c.created_at)
        FROM app_qpd_calculations c
        WHERE c.payment_confirmed_at IS NOT NULL
          AND COALESCE(c.actual_usd_paid, 0) > 0
          AND NOT EXISTS (
            SELECT 1 FROM app_qpd_payments p WHERE p.calculation_id = c.id AND p.currency = 'USD'
          )
        ON CONFLICT (id) DO NOTHING;

        INSERT INTO app_qpd_payments (
          id, calculation_id, business_id, payment_date, currency, amount,
          reference, evidence_reference, is_reversal, is_date_inferred, created_by, created_at
        )
        SELECT
          c.id || '-zig-migrated',
          c.id,
          c.business_id,
          SUBSTRING(COALESCE(c.payment_confirmed_at, c.created_at) FROM 1 FOR 10),
          'ZIG',
          c.actual_zig_paid,
          'Migrated confirmed payment',
          NULL,
          FALSE,
          TRUE,
          NULL,
          COALESCE(c.payment_confirmed_at, c.created_at)
        FROM app_qpd_calculations c
        WHERE c.payment_confirmed_at IS NOT NULL
          AND COALESCE(c.actual_zig_paid, 0) > 0
          AND NOT EXISTS (
            SELECT 1 FROM app_qpd_payments p WHERE p.calculation_id = c.id AND p.currency = 'ZIG'
          )
        ON CONFLICT (id) DO NOTHING;

        UPDATE app_qpd_payments
        SET is_date_inferred = TRUE
        WHERE reference IN ('Migrated confirmed payment', 'Carried forward from superseded calculation')
          AND is_date_inferred = FALSE;

        CREATE TABLE IF NOT EXISTS app_tinyfish_usage (
          id TEXT PRIMARY KEY,
          scope_key TEXT NOT NULL,
          created_at_ms BIGINT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS ix_app_tinyfish_usage_scope_time
          ON app_tinyfish_usage (scope_key, created_at_ms);

        CREATE TABLE IF NOT EXISTS app_rate_limits (
          id TEXT PRIMARY KEY,
          scope_key TEXT NOT NULL,
          created_at_ms BIGINT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS ix_app_rate_limits_scope_time
          ON app_rate_limits (scope_key, created_at_ms);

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

        CREATE INDEX IF NOT EXISTS ix_app_capital_assets_biz
          ON app_capital_assets (business_id);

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
          user_id TEXT NOT NULL,
          plugin_id TEXT NOT NULL,
          enabled BOOLEAN NOT NULL DEFAULT FALSE,
          config JSONB NOT NULL DEFAULT '{}'::jsonb,
          last_sync JSONB,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (user_id, plugin_id)
        );

        ALTER TABLE app_plugin_links DROP CONSTRAINT IF EXISTS app_plugin_links_user_id_fkey;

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
    mfaLastTotpStep:
      r.mfa_last_totp_step !== null && r.mfa_last_totp_step !== undefined
        ? Number(r.mfa_last_totp_step)
        : null,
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
    wp_firm_name: r.wp_firm_name ? String(r.wp_firm_name) : null,
    wp_tin_number: r.wp_tin_number ? String(r.wp_tin_number) : null,
    wp_client_ref: r.wp_client_ref ? String(r.wp_client_ref) : null,
    wp_prepared_by: r.wp_prepared_by ? String(r.wp_prepared_by) : null,
    wp_reviewed_by: r.wp_reviewed_by ? String(r.wp_reviewed_by) : null,
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
}

function mapPaymentRow(r: Record<string, unknown>): StoredPayment {
  return {
    id: String(r.id),
    calculation_id: String(r.calculation_id),
    business_id: String(r.business_id),
    payment_date: String(r.payment_date),
    currency: (String(r.currency) === "ZIG" ? "ZIG" : "USD") as "USD" | "ZIG",
    amount: Number(r.amount),
    reference: r.reference ? String(r.reference) : null,
    evidence_reference: r.evidence_reference ? String(r.evidence_reference) : null,
    is_reversal: Boolean(r.is_reversal),
    idempotency_key: r.idempotency_key ? String(r.idempotency_key) : null,
    source_payment_id: r.source_payment_id ? String(r.source_payment_id) : null,
    is_date_inferred: Boolean(r.is_date_inferred),
    created_by: r.created_by ? String(r.created_by) : null,
    created_at: String(r.created_at),
  };
}

function mapCalcRow(r: Record<string, unknown>, payments: StoredPayment[] = []): StoredCalculation {
  const rawStatus = r.status ? String(r.status) : "active";
  const status: CalculationStatus =
    rawStatus === "superseded" || rawStatus === "voided" ? rawStatus : "active";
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
    status,
    superseded_by_id: r.superseded_by_id ? String(r.superseded_by_id) : null,
    voided_at: r.voided_at ? String(r.voided_at) : null,
    payments,
    created_at: String(r.created_at),
  };
}

export async function withPgTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  await ensurePgSchema();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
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
      mfa_enabled, mfa_secret, mfa_secret_pending, mfa_last_totp_step,
      verification_code_hash, verification_code_expires_at, verification_attempts,
      reset_code_hash, reset_code_expires_at, reset_attempts, created_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
    ON CONFLICT (id) DO UPDATE SET
      email = EXCLUDED.email,
      hashed_password = EXCLUDED.hashed_password,
      google_id = EXCLUDED.google_id,
      is_active = EXCLUDED.is_active,
      is_verified = EXCLUDED.is_verified,
      mfa_enabled = EXCLUDED.mfa_enabled,
      mfa_secret = EXCLUDED.mfa_secret,
      mfa_secret_pending = EXCLUDED.mfa_secret_pending,
      mfa_last_totp_step = EXCLUDED.mfa_last_totp_step,
      verification_code_hash = EXCLUDED.verification_code_hash,
      verification_code_expires_at = EXCLUDED.verification_code_expires_at,
      verification_attempts = EXCLUDED.verification_attempts,
      reset_code_hash = EXCLUDED.reset_code_hash,
      reset_code_expires_at = EXCLUDED.reset_code_expires_at,
      reset_attempts = EXCLUDED.reset_attempts`,
    [
      u.id, u.email, u.hashedPassword, u.googleId, u.isActive, u.isVerified, u.isStudyGuest,
      u.mfaEnabled, u.mfaSecret, u.mfaSecretPending, u.mfaLastTotpStep ?? null,
      u.verificationCodeHash, u.verificationCodeExpiresAt, u.verificationAttempts,
      u.resetCodeHash, u.resetCodeExpiresAt, u.resetAttempts, u.createdAt,
    ]
  );
}

export async function pgConsumeMfaChallenge(jti: string, userId: string, expiresAt: number): Promise<boolean> {
  await ensurePgSchema();
  const res = await getPool().query(
    `INSERT INTO app_mfa_challenges (jti, user_id, expires_at, consumed_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (jti) DO NOTHING
     RETURNING jti`,
    [jti, userId, expiresAt, Date.now()]
  );
  return (res.rowCount ?? 0) === 1;
}

export async function pgRecordMfaTotpStep(userId: string, step: number): Promise<boolean> {
  await ensurePgSchema();
  const res = await getPool().query(
    `UPDATE app_users
     SET mfa_last_totp_step = $2
     WHERE id = $1 AND (mfa_last_totp_step IS NULL OR mfa_last_totp_step < $2)
     RETURNING id`,
    [userId, step]
  );
  return (res.rowCount ?? 0) === 1;
}

export async function pgDeleteUser(id: string): Promise<void> {
  await ensurePgSchema();
  await getPool().query("DELETE FROM app_users WHERE id = $1", [id]);
}

export async function pgSaveRefreshToken(rec: StoredRefreshToken): Promise<void> {
  await ensurePgSchema();
  await getPool().query(
    `INSERT INTO app_refresh_tokens (token_hash, user_id, expires_at, revoked, rotated_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (token_hash) DO UPDATE SET revoked = EXCLUDED.revoked, rotated_at = EXCLUDED.rotated_at`,
    [rec.tokenHash, rec.userId, rec.expiresAt, rec.revoked, rec.rotatedAt ?? null]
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
    rotatedAt: r.rotated_at !== null && r.rotated_at !== undefined ? Number(r.rotated_at) : null,
  };
}

export async function pgConsumeRefreshToken(tokenHash: string, nowMs: number): Promise<StoredRefreshToken | null> {
  await ensurePgSchema();
  const res = await getPool().query(
    `UPDATE app_refresh_tokens
     SET revoked = TRUE, rotated_at = $2
     WHERE token_hash = $1 AND revoked = FALSE AND expires_at >= $2
     RETURNING *`,
    [tokenHash, nowMs]
  );
  if (!res.rows[0]) return null;
  const r = res.rows[0];
  return {
    tokenHash: String(r.token_hash),
    userId: String(r.user_id),
    expiresAt: Number(r.expires_at),
    revoked: true,
    rotatedAt: nowMs,
  };
}

export async function pgRevokeAllTokensForUser(userId: string): Promise<void> {
  await ensurePgSchema();
  await getPool().query("UPDATE app_refresh_tokens SET revoked = TRUE, rotated_at = NULL WHERE user_id = $1", [userId]);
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
       wp_firm_name, wp_tin_number, wp_client_ref, wp_prepared_by, wp_reviewed_by,
       created_at, updated_at
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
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
       wp_firm_name = EXCLUDED.wp_firm_name,
       wp_tin_number = EXCLUDED.wp_tin_number,
       wp_client_ref = EXCLUDED.wp_client_ref,
       wp_prepared_by = EXCLUDED.wp_prepared_by,
       wp_reviewed_by = EXCLUDED.wp_reviewed_by,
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
      b.wp_firm_name ?? null,
      b.wp_tin_number ?? null,
      b.wp_client_ref ?? null,
      b.wp_prepared_by ?? null,
      b.wp_reviewed_by ?? null,
      b.created_at,
      b.updated_at,
    ]
  );
}

export async function pgDeleteBusiness(userId: string, businessId: string): Promise<void> {
  await ensurePgSchema();
  await getPool().query("DELETE FROM app_businesses WHERE id = $1 AND user_id = $2", [businessId, userId]);
}

function calcNetLedgerTotals(payments: StoredPayment[]): { usd: number; zig: number } {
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

export async function pgListCalculations(
  businessId: string,
  filter?: { status?: CalculationStatus | "all"; taxYear?: number; limit?: number; offset?: number }
): Promise<StoredCalculation[]> {
  await ensurePgSchema();
  const conditions = ["business_id = $1"];
  const params: unknown[] = [businessId];
  let idx = 2;
  if (filter?.status && filter.status !== "all") {
    conditions.push(`status = $${idx++}`);
    params.push(filter.status);
  }
  if (filter?.taxYear !== undefined) {
    conditions.push(`tax_year = $${idx++}`);
    params.push(filter.taxYear);
  }
  let sql = `SELECT * FROM app_qpd_calculations WHERE ${conditions.join(" AND ")} ORDER BY tax_year DESC, created_at DESC, id DESC`;
  if (filter?.limit !== undefined) {
    sql += ` LIMIT $${idx++}`;
    params.push(filter.limit);
  }
  if (filter?.offset !== undefined && filter.offset > 0) {
    sql += ` OFFSET $${idx++}`;
    params.push(filter.offset);
  }
  const res = await getPool().query(sql, params);
  if (res.rows.length === 0) return [];
  const calcIds = res.rows.map((r) => String(r.id));
  const payRes = await getPool().query(
    "SELECT * FROM app_qpd_payments WHERE calculation_id = ANY($1::text[]) ORDER BY payment_date ASC, created_at ASC",
    [calcIds]
  );
  const paymentsByCalc = new Map<string, StoredPayment[]>();
  for (const row of payRes.rows) {
    const p = mapPaymentRow(row);
    const bucket = paymentsByCalc.get(p.calculation_id);
    if (bucket) bucket.push(p);
    else paymentsByCalc.set(p.calculation_id, [p]);
  }
  return res.rows.map((r) => mapCalcRow(r, paymentsByCalc.get(String(r.id)) ?? []));
}

export async function pgGetCalculation(businessId: string, calcId: string): Promise<StoredCalculation | null> {
  await ensurePgSchema();
  const res = await getPool().query(
    "SELECT * FROM app_qpd_calculations WHERE id = $1 AND business_id = $2 LIMIT 1",
    [calcId, businessId]
  );
  if (!res.rows[0]) return null;
  const payRes = await getPool().query(
    "SELECT * FROM app_qpd_payments WHERE calculation_id = $1 ORDER BY payment_date ASC, created_at ASC",
    [calcId]
  );
  return mapCalcRow(res.rows[0], payRes.rows.map(mapPaymentRow));
}

export async function pgInsertCalculation(c: StoredCalculation): Promise<void> {
  await ensurePgSchema();
  await getPool().query(
    `INSERT INTO app_qpd_calculations (
      id, business_id, tax_year, quarter_label, quarter, input_json, result_json,
      actual_usd_paid, actual_zig_paid, payment_confirmed_at, status, superseded_by_id, voided_at, created_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [
      c.id, c.business_id, c.tax_year, c.quarter_label, c.quarter,
      JSON.stringify(c.input_json), JSON.stringify(c.result_json),
      c.actual_usd_paid, c.actual_zig_paid, c.payment_confirmed_at,
      c.status ?? "active", c.superseded_by_id ?? null, c.voided_at ?? null, c.created_at,
    ]
  );
}

export async function pgCreateCalculationAndSupersedeAtomic(
  record: StoredCalculation,
  carryConfirmedPayment: boolean,
  actingUserId: string
): Promise<StoredCalculation> {
  return withPgTransaction(async (client) => {
    // Lock business row to serialize concurrent revisions on the same quarter.
    await client.query("SELECT id FROM app_businesses WHERE id = $1 FOR UPDATE", [record.business_id]);

    const priorRes = await client.query(
      `SELECT * FROM app_qpd_calculations
       WHERE business_id = $1 AND tax_year = $2 AND quarter = $3 AND status = 'active'
       ORDER BY created_at DESC, id DESC
       FOR UPDATE`,
      [record.business_id, record.tax_year, record.quarter]
    );
    const priorRows = priorRes.rows;
    const latestPriorRow = priorRows[0] ?? null;

    const carriedPayments: StoredPayment[] = [];
    let carriedUsdPaid: number | null = record.actual_usd_paid;
    let carriedZigPaid: number | null = record.actual_zig_paid;
    let carriedConfirmedAt: string | null = record.payment_confirmed_at;

    if (carryConfirmedPayment && latestPriorRow) {
      const priorPayRes = await client.query(
        "SELECT * FROM app_qpd_payments WHERE calculation_id = $1 ORDER BY payment_date ASC, created_at ASC",
        [String(latestPriorRow.id)]
      );
      const priorPayments = priorPayRes.rows.map(mapPaymentRow);
      if (priorPayments.length > 0) {
        for (const oldP of priorPayments) {
          carriedPayments.push({
            ...oldP,
            id: crypto.randomUUID(),
            calculation_id: record.id,
            idempotency_key: null,
            source_payment_id: oldP.source_payment_id ?? oldP.id,
            is_date_inferred: Boolean(oldP.is_date_inferred),
            created_at: record.created_at,
          });
        }
        const net = calcNetLedgerTotals(carriedPayments);
        if (net.usd > 0 || net.zig > 0) {
          carriedUsdPaid = Math.max(0, net.usd);
          carriedZigPaid = Math.max(0, net.zig);
          carriedConfirmedAt = latestPriorRow.payment_confirmed_at
            ? String(latestPriorRow.payment_confirmed_at)
            : record.created_at;
        }
      } else if (latestPriorRow.payment_confirmed_at) {
        const usdAmt = Number(latestPriorRow.actual_usd_paid ?? 0);
        const zigAmt = Number(latestPriorRow.actual_zig_paid ?? 0);
        carriedUsdPaid = usdAmt;
        carriedZigPaid = zigAmt;
        carriedConfirmedAt = String(latestPriorRow.payment_confirmed_at);
        const payDate = carriedConfirmedAt.slice(0, 10);
        if (usdAmt > 0) {
          carriedPayments.push({
            id: crypto.randomUUID(),
            calculation_id: record.id,
            business_id: record.business_id,
            payment_date: payDate,
            currency: "USD",
            amount: usdAmt,
            reference: "Carried forward from superseded calculation",
            evidence_reference: null,
            is_reversal: false,
            idempotency_key: null,
            source_payment_id: null,
            is_date_inferred: true,
            created_by: actingUserId,
            created_at: record.created_at,
          });
        }
        if (zigAmt > 0) {
          carriedPayments.push({
            id: crypto.randomUUID(),
            calculation_id: record.id,
            business_id: record.business_id,
            payment_date: payDate,
            currency: "ZIG",
            amount: zigAmt,
            reference: "Carried forward from superseded calculation",
            evidence_reference: null,
            is_reversal: false,
            idempotency_key: null,
            source_payment_id: null,
            is_date_inferred: true,
            created_by: actingUserId,
            created_at: record.created_at,
          });
        }
      }
    }

    // Supersede BEFORE inserting the new active row so uq_app_qpd_one_active_per_quarter holds.
    if (priorRows.length > 0) {
      await client.query(
        `UPDATE app_qpd_calculations
         SET status = 'superseded', superseded_by_id = $4
         WHERE business_id = $1 AND tax_year = $2 AND quarter = $3 AND status = 'active'`,
        [record.business_id, record.tax_year, record.quarter, record.id]
      );
    }

    await client.query(
      `INSERT INTO app_qpd_calculations (
        id, business_id, tax_year, quarter_label, quarter, input_json, result_json,
        actual_usd_paid, actual_zig_paid, payment_confirmed_at, status, superseded_by_id, voided_at, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'active',NULL,NULL,$11)`,
      [
        record.id, record.business_id, record.tax_year, record.quarter_label, record.quarter,
        JSON.stringify(record.input_json), JSON.stringify(record.result_json),
        carriedUsdPaid, carriedZigPaid, carriedConfirmedAt, record.created_at,
      ]
    );

    for (const p of carriedPayments) {
      await client.query(
        `INSERT INTO app_qpd_payments (
          id, calculation_id, business_id, payment_date, currency, amount,
          reference, evidence_reference, is_reversal, idempotency_key, source_payment_id, is_date_inferred, created_by, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          p.id, p.calculation_id, p.business_id, p.payment_date, p.currency, p.amount,
          p.reference ?? null, p.evidence_reference ?? null, p.is_reversal,
          p.idempotency_key ?? null, p.source_payment_id ?? null, Boolean(p.is_date_inferred),
          p.created_by ?? null, p.created_at,
        ]
      );
    }

    return {
      ...record,
      actual_usd_paid: carriedUsdPaid,
      actual_zig_paid: carriedZigPaid,
      payment_confirmed_at: carriedConfirmedAt,
      status: "active",
      superseded_by_id: null,
      voided_at: null,
      payments: carriedPayments,
    };
  });
}

export async function pgSupersedeQuarterCalculations(
  businessId: string,
  taxYear: number,
  quarter: number,
  supersededById: string
): Promise<void> {
  await ensurePgSchema();
  await getPool().query(
    `UPDATE app_qpd_calculations
     SET status = 'superseded', superseded_by_id = $4
     WHERE business_id = $1 AND tax_year = $2 AND quarter = $3 AND status = 'active' AND id <> $4`,
    [businessId, taxYear, quarter, supersededById]
  );
}

export async function pgVoidCalculation(businessId: string, calcId: string): Promise<StoredCalculation | null> {
  const result = await pgVoidCalculationAtomic(businessId, calcId);
  if (result.kind === "not_found") return null;
  if (result.kind === "conflict") {
    throw new Error(`Calculation is already ${result.status} and cannot be voided.`);
  }
  return result.calculation;
}

export async function pgVoidCalculationAtomic(
  businessId: string,
  calcId: string
): Promise<
  | { kind: "not_found" }
  | { kind: "conflict"; status: CalculationStatus }
  | { kind: "ok"; calculation: StoredCalculation }
> {
  return withPgTransaction(async (client) => {
    const res = await client.query(
      "SELECT * FROM app_qpd_calculations WHERE id = $1 AND business_id = $2 FOR UPDATE",
      [calcId, businessId]
    );
    if (!res.rows[0]) return { kind: "not_found" };
    const existingStatus = String(res.rows[0].status || "active") as CalculationStatus;
    if (existingStatus !== "active") {
      return { kind: "conflict", status: existingStatus };
    }
    const voidedAt = new Date().toISOString();
    const upd = await client.query(
      `UPDATE app_qpd_calculations
       SET status = 'voided', voided_at = $3
       WHERE id = $1 AND business_id = $2
       RETURNING *`,
      [calcId, businessId, voidedAt]
    );
    const payRes = await client.query(
      "SELECT * FROM app_qpd_payments WHERE calculation_id = $1 ORDER BY payment_date ASC, created_at ASC",
      [calcId]
    );
    return {
      kind: "ok",
      calculation: mapCalcRow(upd.rows[0], payRes.rows.map(mapPaymentRow)),
    };
  });
}

export async function pgListPayments(calcId: string): Promise<StoredPayment[]> {
  await ensurePgSchema();
  const res = await getPool().query(
    "SELECT * FROM app_qpd_payments WHERE calculation_id = $1 ORDER BY payment_date ASC, created_at ASC",
    [calcId]
  );
  return res.rows.map(mapPaymentRow);
}

export async function pgInsertPayment(p: StoredPayment): Promise<void> {
  await ensurePgSchema();
  await getPool().query(
    `INSERT INTO app_qpd_payments (
      id, calculation_id, business_id, payment_date, currency, amount,
      reference, evidence_reference, is_reversal, idempotency_key, source_payment_id, is_date_inferred, created_by, created_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [
      p.id, p.calculation_id, p.business_id, p.payment_date, p.currency, p.amount,
      p.reference ?? null, p.evidence_reference ?? null, p.is_reversal,
      p.idempotency_key ?? null, p.source_payment_id ?? null, Boolean(p.is_date_inferred),
      p.created_by ?? null, p.created_at,
    ]
  );
}

export async function pgRecordPaymentAtomic(
  businessId: string,
  calcId: string,
  payment: StoredPayment
): Promise<
  | { kind: "not_found" }
  | { kind: "conflict"; detail: string }
  | { kind: "validation_error"; detail: string }
  | { kind: "duplicate"; payment: StoredPayment }
  | { kind: "created"; payment: StoredPayment; calculation: StoredCalculation }
> {
  return withPgTransaction(async (client) => {
    const calcRes = await client.query(
      "SELECT * FROM app_qpd_calculations WHERE id = $1 AND business_id = $2 FOR UPDATE",
      [calcId, businessId]
    );
    if (!calcRes.rows[0]) return { kind: "not_found" };

    if (payment.idempotency_key) {
      const dupRes = await client.query(
        "SELECT * FROM app_qpd_payments WHERE calculation_id = $1 AND idempotency_key = $2 LIMIT 1",
        [calcId, payment.idempotency_key]
      );
      if (dupRes.rows[0]) {
        return { kind: "duplicate", payment: mapPaymentRow(dupRes.rows[0]) };
      }
    }

    const status = String(calcRes.rows[0].status || "active");
    if (status !== "active") {
      return {
        kind: "conflict",
        detail: "Cannot record payments against a superseded or voided calculation.",
      };
    }

    const payRes = await client.query(
      "SELECT * FROM app_qpd_payments WHERE calculation_id = $1 ORDER BY payment_date ASC, created_at ASC",
      [calcId]
    );
    const existingPayments = payRes.rows.map(mapPaymentRow);
    const currentNet = calcNetLedgerTotals(existingPayments);
    if (payment.is_reversal) {
      const available = payment.currency === "USD" ? currentNet.usd : currentNet.zig;
      if (payment.amount > available + 0.005) {
        return {
          kind: "validation_error",
          detail: `Reversal amount (${payment.amount.toFixed(2)} ${payment.currency}) exceeds recorded payments (${available.toFixed(2)} ${payment.currency}).`,
        };
      }
    }

    await client.query(
      `INSERT INTO app_qpd_payments (
        id, calculation_id, business_id, payment_date, currency, amount,
        reference, evidence_reference, is_reversal, idempotency_key, source_payment_id, is_date_inferred, created_by, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        payment.id, payment.calculation_id, payment.business_id, payment.payment_date, payment.currency, payment.amount,
        payment.reference ?? null, payment.evidence_reference ?? null, payment.is_reversal,
        payment.idempotency_key ?? null, payment.source_payment_id ?? null, Boolean(payment.is_date_inferred),
        payment.created_by ?? null, payment.created_at,
      ]
    );

    const nextPayments = [...existingPayments, payment];
    const net = calcNetLedgerTotals(nextPayments);
    const hasNet = net.usd > 0 || net.zig > 0;
    const usdVal = hasNet ? Math.max(0, net.usd) : null;
    const zigVal = hasNet ? Math.max(0, net.zig) : null;
    const confirmedAt = hasNet ? new Date().toISOString() : null;

    const updRes = await client.query(
      `UPDATE app_qpd_calculations
       SET actual_usd_paid = $1, actual_zig_paid = $2, payment_confirmed_at = $3
       WHERE id = $4 AND business_id = $5
       RETURNING *`,
      [usdVal, zigVal, confirmedAt, calcId, businessId]
    );

    return {
      kind: "created",
      payment,
      calculation: mapCalcRow(updRes.rows[0], nextPayments),
    };
  });
}

export async function pgConfirmCalculationPayment(
  businessId: string,
  calcId: string,
  usd: number | null,
  zig: number | null,
  confirmedAt: string | null
): Promise<StoredCalculation | null> {
  await ensurePgSchema();
  const res = await getPool().query(
    `UPDATE app_qpd_calculations
     SET actual_usd_paid = $1, actual_zig_paid = $2, payment_confirmed_at = $3
     WHERE id = $4 AND business_id = $5
     RETURNING id`,
    [usd, zig, confirmedAt, calcId, businessId]
  );
  if (!res.rows[0]) return null;
  return pgGetCalculation(businessId, calcId);
}

export async function pgConfirmCalculationPaymentAtomic(
  businessId: string,
  calcId: string,
  usd: number,
  zig: number,
  confirmedAt: string,
  meta: { paymentDate?: string; reference?: string | null; evidenceReference?: string | null; userId?: string }
): Promise<
  | { kind: "not_found" }
  | { kind: "conflict"; detail: string }
  | { kind: "ok"; calculation: StoredCalculation }
> {
  return withPgTransaction(async (client) => {
    const calcRes = await client.query(
      "SELECT * FROM app_qpd_calculations WHERE id = $1 AND business_id = $2 FOR UPDATE",
      [calcId, businessId]
    );
    if (!calcRes.rows[0]) return { kind: "not_found" };
    if (String(calcRes.rows[0].status || "active") !== "active") {
      return { kind: "conflict", detail: "Cannot update payments on a superseded or voided calculation." };
    }

    const payRes = await client.query(
      "SELECT * FROM app_qpd_payments WHERE calculation_id = $1 ORDER BY payment_date ASC, created_at ASC",
      [calcId]
    );
    const existingPayments = payRes.rows.map(mapPaymentRow);
    const currentNet = calcNetLedgerTotals(existingPayments);
    const deltaUsd = Math.round((usd - currentNet.usd) * 100) / 100;
    const deltaZig = Math.round((zig - currentNet.zig) * 100) / 100;
    const payDate = meta.paymentDate || new Date().toISOString().slice(0, 10);
    const ref = meta.reference?.trim() || "Quick total reconciliation adjustment";
    const evidenceRef = meta.evidenceReference?.trim() || null;
    const nowIso = new Date().toISOString();

    const synthetic: StoredPayment[] = [];
    if (Math.abs(deltaUsd) >= 0.01) {
      synthetic.push({
        id: crypto.randomUUID(),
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
        created_by: meta.userId ?? null,
        created_at: nowIso,
      });
    }
    if (Math.abs(deltaZig) >= 0.01) {
      synthetic.push({
        id: crypto.randomUUID(),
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
        created_by: meta.userId ?? null,
        created_at: nowIso,
      });
    }

    for (const p of synthetic) {
      await client.query(
        `INSERT INTO app_qpd_payments (
          id, calculation_id, business_id, payment_date, currency, amount,
          reference, evidence_reference, is_reversal, idempotency_key, source_payment_id, is_date_inferred, created_by, created_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          p.id, p.calculation_id, p.business_id, p.payment_date, p.currency, p.amount,
          p.reference ?? null, p.evidence_reference ?? null, p.is_reversal,
          null, null, false, p.created_by ?? null, p.created_at,
        ]
      );
    }

    const updRes = await client.query(
      `UPDATE app_qpd_calculations
       SET actual_usd_paid = $1, actual_zig_paid = $2, payment_confirmed_at = $3
       WHERE id = $4 AND business_id = $5
       RETURNING *`,
      [usd, zig, confirmedAt, calcId, businessId]
    );
    return {
      kind: "ok",
      calculation: mapCalcRow(updRes.rows[0], [...existingPayments, ...synthetic]),
    };
  });
}

export async function pgEnforceTinyFishQuota(
  scopeKey: string,
  windowMs: number,
  maxRuns: number
): Promise<boolean> {
  return withPgTransaction(async (client) => {
    const nowMs = Date.now();
    const cutoffMs = nowMs - windowMs;
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`tinyfish:${scopeKey}`]);
    await client.query("DELETE FROM app_tinyfish_usage WHERE created_at_ms < $1", [cutoffMs]);
    const countRes = await client.query(
      "SELECT COUNT(*)::int AS cnt FROM app_tinyfish_usage WHERE scope_key = $1 AND created_at_ms >= $2",
      [scopeKey, cutoffMs]
    );
    const count = Number(countRes.rows[0]?.cnt ?? 0);
    if (count >= maxRuns) {
      return false;
    }
    await client.query(
      "INSERT INTO app_tinyfish_usage (id, scope_key, created_at_ms) VALUES ($1, $2, $3)",
      [crypto.randomUUID(), scopeKey, nowMs]
    );
    return true;
  });
}

export async function pgCheckSlidingWindowRateLimit(
  scopeKey: string,
  maxRequests: number,
  windowMs: number,
  nowMs = Date.now()
): Promise<{ allowed: boolean; remaining: number; retryAfterSec: number }> {
  return withPgTransaction(async (client) => {
    const cutoffMs = nowMs - windowMs;
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`rl:${scopeKey}`]);
    await client.query("DELETE FROM app_rate_limits WHERE created_at_ms < $1", [cutoffMs]);
    const statsRes = await client.query(
      "SELECT COUNT(*)::int AS cnt, MIN(created_at_ms)::bigint AS oldest FROM app_rate_limits WHERE scope_key = $1 AND created_at_ms >= $2",
      [scopeKey, cutoffMs]
    );
    const count = Number(statsRes.rows[0]?.cnt ?? 0);
    if (count >= maxRequests) {
      const oldest = statsRes.rows[0]?.oldest !== null && statsRes.rows[0]?.oldest !== undefined
        ? Number(statsRes.rows[0].oldest)
        : nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    await client.query(
      "INSERT INTO app_rate_limits (id, scope_key, created_at_ms) VALUES ($1, $2, $3)",
      [crypto.randomUUID(), scopeKey, nowMs]
    );
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - (count + 1)),
      retryAfterSec: 0,
    };
  });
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
  if (entries.length === 0) return;
  await ensurePgSchema();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    for (const e of entries) {
      await client.query(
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
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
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
