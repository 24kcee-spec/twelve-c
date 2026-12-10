import crypto from "crypto";
import {
  AssetCategory,
  Business,
  CalculationStatus,
  CapitalAssetOut,
  MonthlyIncomeEntryOut,
  PluginConfigFields,
  PluginId,
  PluginSyncSummary,
  QpdCalculationOut,
  QpdPaymentOut,
  QpdResultJson,
  QpdStoredInput,
} from "@/lib/types";

export interface StoredUser {
  id: string;
  email: string;
  hashedPassword: string | null;
  googleId: string | null;
  isActive: boolean;
  isVerified: boolean;
  isStudyGuest: boolean;
  mfaEnabled: boolean;
  mfaSecret: string | null;
  mfaSecretPending: string | null;
  mfaLastTotpStep?: number | null;
  verificationCodeHash: string | null;
  verificationCodeExpiresAt: number | null;
  verificationAttempts: number;
  resetCodeHash: string | null;
  resetCodeExpiresAt: number | null;
  resetAttempts: number;
  createdAt: string;
}

export interface StoredRefreshToken {
  tokenHash: string;
  userId: string;
  expiresAt: number;
  revoked: boolean;
  rotatedAt?: number | null;
}

export interface StoredBusiness extends Business {
  userId: string;
}

export interface StoredPayment extends QpdPaymentOut {}

export interface StoredCalculation extends QpdCalculationOut {
  input_json: QpdStoredInput;
  result_json: QpdResultJson;
  payment_confirmed_at: string | null;
  status: CalculationStatus;
  superseded_by_id: string | null;
  voided_at?: string | null;
  payments: StoredPayment[];
}

export interface StoredAsset extends CapitalAssetOut {
  userId: string;
}

export interface StoredMonthlyEntry extends MonthlyIncomeEntryOut {}

export interface StoredPluginLink {
  userId: string;
  pluginId: PluginId;
  enabled: boolean;
  config: PluginConfigFields;
  lastSync: PluginSyncSummary | null;
  updatedAt: string;
}

export interface TwelveCStore {
  users: Map<string, StoredUser>;
  refreshTokens: Map<string, StoredRefreshToken>;
  consumedMfaChallenges: Set<string>;
  businesses: Map<string, StoredBusiness>;
  calculations: Map<string, StoredCalculation>;
  payments: Map<string, StoredPayment>;
  assets: Map<string, StoredAsset>;
  monthlyIncome: Map<string, StoredMonthlyEntry[]>; // key: `${businessId}:${taxYear}`
  pluginLinks: Map<string, StoredPluginLink>; // key: `${userId}:${pluginId}`
}

const globalForStore = globalThis as unknown as { __twelveCStore?: TwelveCStore };

export function getStore(): TwelveCStore {
  if (!globalForStore.__twelveCStore) {
    globalForStore.__twelveCStore = {
      users: new Map(),
      refreshTokens: new Map(),
      consumedMfaChallenges: new Set(),
      businesses: new Map(),
      calculations: new Map(),
      payments: new Map(),
      assets: new Map(),
      monthlyIncome: new Map(),
      pluginLinks: new Map(),
    };
  } else {
    if (!globalForStore.__twelveCStore.consumedMfaChallenges) {
      globalForStore.__twelveCStore.consumedMfaChallenges = new Set();
    }
    if (!globalForStore.__twelveCStore.payments) {
      globalForStore.__twelveCStore.payments = new Map();
    }
  }
  return globalForStore.__twelveCStore;
}

export function findUserByEmail(email: string): StoredUser | undefined {
  const lower = email.trim().toLowerCase();
  for (const user of getStore().users.values()) {
    if (user.email.toLowerCase() === lower) return user;
  }
  return undefined;
}

export function findUserByGoogleId(googleId: string): StoredUser | undefined {
  for (const user of getStore().users.values()) {
    if (user.googleId === googleId) return user;
  }
  return undefined;
}

export function toUserOut(u: StoredUser) {
  return {
    id: u.id,
    email: u.email,
    is_active: u.isActive,
    is_verified: u.isVerified,
    mfa_enabled: u.mfaEnabled,
    has_password: u.hashedPassword !== null,
    is_study_guest: u.isStudyGuest,
  };
}

export function newId(): string {
  return crypto.randomUUID();
}

export const VALID_ASSET_CATEGORIES: AssetCategory[] = [
  "commercial_building",
  "industrial_farm_building",
  "motor_vehicle",
  "machinery_other",
];
