import { Business, BusinessCompliance, QpdCalculationOut } from "./types";

export const DEFAULT_CACHE_TTL_MS = 60_000;

interface CacheEntry<T> {
  value: T;
  updatedAt: number;
}

const store = new Map<string, CacheEntry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();
const listeners = new Map<string, Set<() => void>>();

let cacheEpoch = 0;

export const cacheKeys = {
  businesses: () => "businesses",
  business: (id: string) => `business:${id}`,
  calculations: (businessId: string) => `business:${businessId}:calcs`,
  compliance: (businessId: string, taxYear: number) => `business:${businessId}:compliance:${taxYear}`,
  monthlyIncome: (businessId: string, taxYear: number) => `business:${businessId}:monthly:${taxYear}`,
  assets: (businessId: string) => `business:${businessId}:assets`,
  allowance: (businessId: string, taxYear: number) => `business:${businessId}:allowance:${taxYear}`,
  plugins: () => "plugins",
};

function notifyListeners(changedKey: string) {
  for (const [prefix, subs] of listeners.entries()) {
    if (changedKey === prefix || changedKey.startsWith(prefix)) {
      for (const fn of subs) fn();
    }
  }
}

export function subscribeCacheKey(prefix: string, listener: () => void): () => void {
  let set = listeners.get(prefix);
  if (!set) {
    set = new Set();
    listeners.set(prefix, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) listeners.delete(prefix);
  };
}

export function readCache<T>(key: string): T | undefined {
  return store.get(key)?.value as T | undefined;
}

export function readCacheEntry<T>(
  key: string,
  ttlMs: number = DEFAULT_CACHE_TTL_MS,
  now: number = Date.now()
): { value: T; fresh: boolean; updatedAt: number } | undefined {
  const entry = store.get(key);
  if (!entry) return undefined;
  return {
    value: entry.value as T,
    fresh: now - entry.updatedAt < ttlMs,
    updatedAt: entry.updatedAt,
  };
}

export function writeCache<T>(key: string, value: T, now: number = Date.now()): void {
  store.set(key, { value, updatedAt: now });
  notifyListeners(key);
}

export function invalidateCache(key: string): void {
  if (store.delete(key)) {
    notifyListeners(key);
  }
}

export function invalidateCachePrefix(prefix: string): void {
  let changed = false;
  for (const key of Array.from(store.keys())) {
    if (key.startsWith(prefix)) {
      store.delete(key);
      changed = true;
    }
  }
  if (changed) notifyListeners(prefix);
}

export function clearWorkspaceCache(): void {
  cacheEpoch += 1;
  store.clear();
  inflight.clear();
  for (const subs of listeners.values()) {
    for (const fn of subs) fn();
  }
}

export function getWorkspaceCacheEpoch(): number {
  return cacheEpoch;
}

export function dedupeInflight<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  const epochAtStart = cacheEpoch;
  const promise = fetcher().finally(() => {
    if (inflight.get(key) === promise && cacheEpoch === epochAtStart) {
      inflight.delete(key);
    }
  });
  inflight.set(key, promise);
  return promise;
}

export async function cachedFetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  options?: { force?: boolean; ttlMs?: number; now?: number }
): Promise<T> {
  const ttlMs = options?.ttlMs ?? DEFAULT_CACHE_TTL_MS;
  const now = options?.now ?? Date.now();

  if (!options?.force) {
    const existing = readCacheEntry<T>(key, ttlMs, now);
    if (existing?.fresh) {
      return existing.value;
    }
  }

  const epochAtStart = cacheEpoch;
  const result = await dedupeInflight(key, fetcher);
  if (cacheEpoch === epochAtStart) {
    writeCache(key, result);
  }
  return result;
}

export function seedBusinessesCache(businesses: Business[], now: number = Date.now()): void {
  writeCache(cacheKeys.businesses(), businesses, now);
  for (const b of businesses) {
    store.set(cacheKeys.business(b.id), { value: b, updatedAt: now });
  }
}

export function patchCalculationInList(
  calcs: QpdCalculationOut[] | undefined,
  updated: QpdCalculationOut
): QpdCalculationOut[] | undefined {
  if (!calcs) return undefined;
  let found = false;
  const next = calcs.map((c) => {
    if (c.id === updated.id) {
      found = true;
      return updated;
    }
    return c;
  });
  return found ? next : [updated, ...calcs];
}

export function removeCalculationFromList(
  calcs: QpdCalculationOut[] | undefined,
  calcId: string
): QpdCalculationOut[] | undefined {
  if (!calcs) return undefined;
  return calcs.filter((c) => c.id !== calcId);
}

export function patchCompliancePayment(
  compliance: BusinessCompliance | undefined,
  calcId: string,
  actualUsdPaid: number,
  actualZigPaid: number,
  confirmedAtIso: string = new Date().toISOString()
): BusinessCompliance | undefined {
  if (!compliance) return undefined;
  let touched = false;
  const quarters = compliance.quarters.map((q) => {
    if (q.calculation_id !== calcId) return q;
    touched = true;
    return {
      ...q,
      actual_usd_paid: actualUsdPaid,
      actual_zig_paid: actualZigPaid,
      payment_confirmed_at: confirmedAtIso,
    };
  });
  return touched ? { ...compliance, quarters } : compliance;
}
