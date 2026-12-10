const globalForRateLimit = globalThis as unknown as {
  __twelveCRateLimitBuckets?: Map<string, number[]>;
};

function getBuckets(): Map<string, number[]> {
  return (globalForRateLimit.__twelveCRateLimitBuckets ??= new Map<string, number[]>());
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export function checkSlidingWindowRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
  nowMs = Date.now()
): RateLimitResult {
  const buckets = getBuckets();
  const cutoff = nowMs - windowMs;
  const recent = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= maxRequests) {
    const oldest = recent[0] ?? nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    buckets.set(key, recent);
    return { allowed: false, remaining: 0, retryAfterSec };
  }
  recent.push(nowMs);
  buckets.set(key, recent);

  // Periodic pruning so long-lived processes don't retain stale keys.
  if (buckets.size > 5000) {
    for (const [k, stamps] of buckets.entries()) {
      const live = stamps.filter((ts) => ts > cutoff);
      if (live.length === 0) buckets.delete(k);
      else buckets.set(k, live);
    }
  }

  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - recent.length),
    retryAfterSec: 0,
  };
}

export function resetSlidingWindowRateLimits(): void {
  getBuckets().clear();
}
