import { isControlFlowError, withRetry } from "@/lib/resilience";
import { STOREFRONT_REVALIDATE_SECONDS } from "./constants";
import {
  isKvStorefrontPrimary,
  kvDel,
  kvDelByPrefix,
  kvGetChecked,
  kvSet,
  STOREFRONT_CACHE_KEY_SUFFIX,
} from "./kv-storefront";
import { redisDel, redisDelByPrefix, redisGetChecked, redisSet } from "./redis";

type CacheOptions = {
  revalidate?: number;
  tags?: string[];
  /** Set false when the caller has its own fallback and must fail fast. */
  retry?: boolean;
  /**
   * Set false for admin-edited settings: after an admin save clears Redis, the
   * Next.js Data Cache can still return the pre-save value (stale-while-
   * revalidate), which would be written straight back into Redis.
   */
  dataCache?: boolean;
};

/**
 * Cached payloads carry their own freshness deadline so the entry can outlive
 * it. Once `freshUntil` passes we reload, but the stale copy stays available as
 * a fallback if the origin is failing (HTTP `stale-if-error` semantics).
 */
type CacheEnvelope<T> = {
  __swr: 1;
  value: T;
  freshUntil: number;
};

type MemoryEntry = {
  envelope: CacheEnvelope<unknown>;
  expiresAt: number;
  storedAt: number;
};

/**
 * Suffix (not prefix) so prefix invalidation keeps working.
 * Bump it whenever the stored shape changes, so instances running the previous
 * deployment never read a payload they cannot interpret.
 */
const CACHE_KEY_SUFFIX = STOREFRONT_CACHE_KEY_SUFFIX;

const MAX_MEMORY_ENTRIES = 256;
/** How long a stale copy stays usable after it expires. */
const STALE_MULTIPLIER = 20;
const MIN_STALE_SECONDS = 900;
const MAX_STALE_SECONDS = 86_400;
/**
 * An isolate-local copy is trusted without re-checking shared caches only this
 * long, so an admin invalidation on one instance reaches every instance.
 */
const MEMORY_TRUST_MS = 30_000;
/**
 * Bound while shared cache is unreachable on Workers, where a miss goes straight
 * to the origin. Elsewhere a miss falls through to the tag-aware Data Cache.
 */
const DEGRADED_WORKER_MEMORY_TRUST_MS = 120_000;
const memoryCache = new Map<string, MemoryEntry>();

function isCloudflareWorkerRuntime() {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.userAgent === "string" &&
    navigator.userAgent.includes("Cloudflare-Workers")
  );
}

function staleTtlSeconds(revalidate: number) {
  return Math.min(
    MAX_STALE_SECONDS,
    Math.max(MIN_STALE_SECONDS, revalidate * STALE_MULTIPLIER),
  );
}

function isEnvelope<T>(value: unknown): value is CacheEnvelope<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as CacheEnvelope<T>).__swr === 1 &&
    typeof (value as CacheEnvelope<T>).freshUntil === "number"
  );
}

function memoryGet<T>(
  key: string,
): { envelope: CacheEnvelope<T>; storedAt: number } | null {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  return {
    envelope: entry.envelope as CacheEnvelope<T>,
    storedAt: entry.storedAt,
  };
}

function memorySet<T>(
  key: string,
  envelope: CacheEnvelope<T>,
  ttlSeconds: number,
): void {
  if (memoryCache.size >= MAX_MEMORY_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }

  memoryCache.set(key, {
    envelope: envelope as CacheEnvelope<unknown>,
    expiresAt: Date.now() + Math.max(30, ttlSeconds) * 1000,
    storedAt: Date.now(),
  });
}

export function clearStorefrontMemoryCache(prefix?: string): void {
  if (!prefix) {
    memoryCache.clear();
    return;
  }

  for (const key of memoryCache.keys()) {
    if (key.startsWith(prefix)) {
      memoryCache.delete(key);
    }
  }
}

function sharedKey(key: string) {
  return key + CACHE_KEY_SUFFIX;
}

/**
 * Removes exact keys and key prefixes from KV + Redis and this isolate's memory.
 * Other isolates drop their copies within MEMORY_TRUST_MS.
 */
export async function clearStorefrontCacheEntries(params: {
  keys?: readonly string[];
  prefixes?: readonly string[];
}): Promise<void> {
  const keys = [...new Set(params.keys ?? [])];
  const prefixes = [...new Set(params.prefixes ?? [])];

  for (const key of keys) memoryCache.delete(key);
  for (const prefix of prefixes) clearStorefrontMemoryCache(prefix);

  const sharedKeys = keys.map(sharedKey);
  await Promise.all([
    kvDel(sharedKeys),
    redisDel(sharedKeys),
    ...prefixes.map((prefix) => kvDelByPrefix(prefix)),
    ...prefixes.map((prefix) => redisDelByPrefix(prefix)),
  ]);
}

type ReadResult<T> = {
  envelope: CacheEnvelope<T> | null;
  /** False when only an unverified isolate copy was found; reload to pick up invalidations. */
  trusted: boolean;
  /** True when a shared backend confirmed the entry just now. */
  verified: boolean;
};

function envelopeFromRemote<T>(
  remote: unknown,
  local: CacheEnvelope<T> | null,
  revalidate: number,
): ReadResult<T> {
  if (remote === null || remote === undefined) {
    return { envelope: local, trusted: false, verified: false };
  }

  if (isEnvelope<T>(remote)) {
    if (local && local.freshUntil > remote.freshUntil) {
      return { envelope: local, trusted: true, verified: true };
    }
    return { envelope: remote, trusted: true, verified: true };
  }

  return {
    envelope: {
      __swr: 1,
      value: remote as T,
      freshUntil: Date.now() + revalidate * 1000,
    },
    trusted: true,
    verified: true,
  };
}

/**
 * Reads the newest envelope: memory → KV (Workers primary) → Redis → miss.
 */
async function readEnvelope<T>(
  key: string,
  revalidate: number,
): Promise<ReadResult<T>> {
  const hit = memoryGet<T>(key);
  const local = hit?.envelope ?? null;
  const localAge = hit ? Date.now() - hit.storedAt : Number.POSITIVE_INFINITY;
  if (local && local.freshUntil > Date.now() && localAge < MEMORY_TRUST_MS) {
    return { envelope: local, trusted: true, verified: false };
  }

  const cacheKey = sharedKey(key);
  const kvPrimary = isKvStorefrontPrimary();

  if (kvPrimary) {
    const kvRead = await kvGetChecked<unknown>(cacheKey);
    if (kvRead.ok) {
      if (kvRead.value !== null && kvRead.value !== undefined) {
        return envelopeFromRemote<T>(kvRead.value, local, revalidate);
      }
      // KV miss: try Redis and warm KV when Redis has a value.
      const redisRead = await redisGetChecked<unknown>(cacheKey);
      if (redisRead.ok && redisRead.value != null) {
        void kvSet(cacheKey, redisRead.value, staleTtlSeconds(revalidate));
        return envelopeFromRemote<T>(redisRead.value, local, revalidate);
      }
      if (redisRead.ok) {
        return { envelope: local, trusted: false, verified: false };
      }
      // Redis unavailable after KV miss.
      const trustMs = isCloudflareWorkerRuntime()
        ? DEGRADED_WORKER_MEMORY_TRUST_MS
        : MEMORY_TRUST_MS;
      return { envelope: local, trusted: localAge < trustMs, verified: false };
    }
    // KV unavailable: fall through to Redis as sole shared backend.
  }

  const read = await redisGetChecked<unknown>(cacheKey);

  if (!read.ok) {
    const trustMs = isCloudflareWorkerRuntime()
      ? DEGRADED_WORKER_MEMORY_TRUST_MS
      : MEMORY_TRUST_MS;
    return { envelope: local, trusted: localAge < trustMs, verified: false };
  }

  return envelopeFromRemote<T>(read.value, local, revalidate);
}

/**
 * Read-through cache: Cloudflare KV (Workers primary) + Upstash Redis
 * (parallel secondary) + Next.js Data Cache on Node.
 *
 * On Cloudflare Workers, skip `unstable_cache` — it can hang without a cache
 * binding and Cloudflare then returns Error 1101.
 *
 * Loaders are retried on transient transport faults. If they still fail, the
 * last known-good value is served rather than throwing a render-killing error.
 */
export async function withStorefrontCache<T>(
  key: string,
  loader: () => Promise<T>,
  options: CacheOptions = {},
): Promise<T> {
  const revalidate = options.revalidate ?? STOREFRONT_REVALIDATE_SECONDS;
  const staleTtl = staleTtlSeconds(revalidate);

  const {
    envelope: cached,
    trusted,
    verified,
  } = await readEnvelope<T>(key, revalidate);
  if (trusted && cached && cached.freshUntil > Date.now()) {
    if (verified) memorySet(key, cached, staleTtl);
    return cached.value;
  }

  const load =
    options.retry === false
      ? loader
      : () => withRetry(loader, { label: `cache:${key}` });

  try {
    let value: T;

    if (isCloudflareWorkerRuntime() || options.dataCache === false) {
      value = await load();
    } else {
      const { unstable_cache } = await import("next/cache");
      const tags = options.tags ?? [];
      value = await unstable_cache(load, [key], { revalidate, tags })();
    }

    const envelope: CacheEnvelope<T> = {
      __swr: 1,
      value,
      freshUntil: Date.now() + revalidate * 1000,
    };
    memorySet(key, envelope, staleTtl);
    const cacheKey = sharedKey(key);
    void kvSet(cacheKey, envelope, staleTtl);
    void redisSet(cacheKey, envelope, staleTtl);
    return value;
  } catch (error) {
    if (isControlFlowError(error)) throw error;

    if (cached) {
      console.error(
        `[cache] loader failed for "${key}"; serving stale value:`,
        error instanceof Error ? error.message : error,
      );
      return cached.value;
    }

    throw error;
  }
}
