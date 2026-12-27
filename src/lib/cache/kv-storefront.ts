/**
 * Cloudflare KV adapter for the storefront shared cache.
 *
 * Primary on Workers (binding STOREFRONT_CACHE). Soft-fails when the binding
 * is missing (Vercel / local) so Redis remains the shared backend there.
 */

/** Same suffix as Redis so key shapes stay aligned across backends. */
export const STOREFRONT_CACHE_KEY_SUFFIX = "|v2";

/** Cap prefix invalidation so a huge namespace cannot hang a request. */
const MAX_PREFIX_LIST_PAGES = 20;
const MAX_PREFIX_DELETE_KEYS = 2_000;

type KvNamespaceLike = {
  get: (key: string, options?: { type: "json" }) => Promise<unknown | null>;
  put: (
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ) => Promise<void>;
  delete: (key: string) => Promise<void>;
  list: (options?: {
    prefix?: string;
    cursor?: string;
    limit?: number;
  }) => Promise<{
    keys: Array<{ name: string }>;
    list_complete: boolean;
    cursor?: string;
  }>;
};

function getKvNamespace(): KvNamespaceLike | null {
  try {
    // Sync context is available inside a Worker request on OpenNext.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getCloudflareContext } = require("@opennextjs/cloudflare") as {
      getCloudflareContext: (opts?: { async?: boolean }) => {
        env?: { STOREFRONT_CACHE?: KvNamespaceLike };
      };
    };
    const ns = getCloudflareContext()?.env?.STOREFRONT_CACHE;
    return ns ?? null;
  } catch {
    return null;
  }
}

export function isKvStorefrontCacheEnabled(): boolean {
  return getKvNamespace() !== null;
}

/**
 * Prefer Redis when STOREFRONT_CACHE_PRIMARY=redis (rollback without undeploying KV).
 * Default: kv (primary on Workers when binding exists).
 */
export function isKvStorefrontPrimary(): boolean {
  const mode = process.env.STOREFRONT_CACHE_PRIMARY?.trim().toLowerCase();
  if (mode === "redis") return false;
  return isKvStorefrontCacheEnabled();
}

export async function kvGetChecked<T>(
  key: string,
): Promise<{ ok: true; value: T | null } | { ok: false }> {
  const ns = getKvNamespace();
  if (!ns) return { ok: false };
  try {
    const value = (await ns.get(key, { type: "json" })) as T | null;
    return { ok: true, value };
  } catch (error) {
    console.warn("[cache] KV GET failed:", error);
    return { ok: false };
  }
}

export async function kvSet<T>(
  key: string,
  value: T,
  ttlSeconds: number,
): Promise<void> {
  const ns = getKvNamespace();
  if (!ns) return;
  try {
    // KV requires expirationTtl >= 60 when set.
    const expirationTtl = Math.max(60, Math.floor(ttlSeconds));
    await ns.put(key, JSON.stringify(value), { expirationTtl });
  } catch (error) {
    console.warn("[cache] KV SET failed:", error);
  }
}

export async function kvDel(keys: readonly string[]): Promise<void> {
  if (keys.length === 0) return;
  const ns = getKvNamespace();
  if (!ns) return;
  try {
    await Promise.all(keys.map((key) => ns.delete(key)));
  } catch (error) {
    console.warn("[cache] KV DEL failed:", error);
  }
}

/**
 * List + delete by prefix. Bounded so invalidation cannot hang the isolate.
 * Logs if truncated so ops can notice incomplete clears.
 */
export async function kvDelByPrefix(prefix: string): Promise<void> {
  const ns = getKvNamespace();
  if (!ns) return;

  try {
    let cursor: string | undefined;
    let deleted = 0;
    let truncated = false;

    for (let page = 0; page < MAX_PREFIX_LIST_PAGES; page += 1) {
      const listed = await ns.list({
        prefix,
        cursor,
        limit: 1000,
      });
      const names = listed.keys.map((k) => k.name);
      if (names.length > 0) {
        const remaining = MAX_PREFIX_DELETE_KEYS - deleted;
        const batch = names.slice(0, Math.max(0, remaining));
        await Promise.all(batch.map((name) => ns.delete(name)));
        deleted += batch.length;
        if (batch.length < names.length) {
          truncated = true;
          break;
        }
      }
      if (listed.list_complete || deleted >= MAX_PREFIX_DELETE_KEYS) {
        if (!listed.list_complete && deleted >= MAX_PREFIX_DELETE_KEYS) {
          truncated = true;
        }
        break;
      }
      cursor = listed.cursor;
      if (!cursor) break;
    }

    if (truncated) {
      console.warn(
        `[cache] KV DEL by prefix truncated for "${prefix}" after ${deleted} keys`,
      );
    }
  } catch (error) {
    console.warn("[cache] KV DEL by prefix failed:", error);
  }
}
