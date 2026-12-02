/**
 * Request guards for the public search API: a small TTL+LRU result cache and a
 * per-key token bucket. Both are in-process (the web app runs as a single
 * container) and both take an injectable clock so they can be tested without
 * sleeping.
 */

export type TtlCache<T> = {
  get(key: string): T | null;
  set(key: string, value: T): void;
  clear(): void;
  readonly size: number;
};

/**
 * TTL cache with LRU eviction. Insertion order doubles as recency: a hit is
 * re-inserted so the oldest entries are the ones dropped when full.
 */
export function createTtlCache<T>(
  ttlMs: number,
  maxEntries = 200,
  now: () => number = Date.now
): TtlCache<T> {
  const store = new Map<string, { at: number; value: T }>();
  return {
    get(key: string): T | null {
      const hit = store.get(key);
      if (!hit) return null;
      if (now() - hit.at > ttlMs) {
        store.delete(key);
        return null;
      }
      store.delete(key);
      store.set(key, hit);
      return hit.value;
    },
    set(key: string, value: T): void {
      store.delete(key);
      store.set(key, { at: now(), value });
      while (store.size > maxEntries) {
        const oldest = store.keys().next();
        if (oldest.done) break;
        store.delete(oldest.value);
      }
    },
    clear(): void {
      store.clear();
    },
    get size(): number {
      return store.size;
    },
  };
}

export type RateLimiter = {
  /** true = allowed; false = over budget for this key. */
  take(key: string): boolean;
  size(): number;
};

/**
 * Token bucket per key. `capacity` is the burst size and `refillPerSecond` the
 * sustained rate; a key starts full so the first request from an address is
 * never refused. The one in-memory limiter for the app (search, contact,
 * analytics events): valid because web runs as a single long-lived container.
 */
export function createRateLimiter(opts: {
  capacity: number;
  refillPerSecond: number;
  now?: () => number;
  maxKeys?: number;
}): RateLimiter {
  const now = opts.now ?? Date.now;
  const maxKeys = opts.maxKeys ?? 5000;
  const buckets = new Map<string, { tokens: number; at: number }>();

  function prune() {
    // Map preserves insertion order, so the first keys are the stalest.
    while (buckets.size > maxKeys) {
      const oldest = buckets.keys().next();
      if (oldest.done) break;
      buckets.delete(oldest.value);
    }
  }

  return {
    take(key: string): boolean {
      const t = now();
      const bucket = buckets.get(key) ?? { tokens: opts.capacity, at: t };
      const elapsed = Math.max(0, (t - bucket.at) / 1000);
      bucket.tokens = Math.min(
        opts.capacity,
        bucket.tokens + elapsed * opts.refillPerSecond
      );
      bucket.at = t;
      const allowed = bucket.tokens >= 1;
      if (allowed) bucket.tokens -= 1;
      buckets.delete(key);
      buckets.set(key, bucket);
      prune();
      return allowed;
    },
    size(): number {
      return buckets.size;
    },
  };
}
