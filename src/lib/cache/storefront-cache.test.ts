const redisStore = new Map<string, unknown>();
let redisAvailable = true;

const kvStore = new Map<string, unknown>();
let kvAvailable = false;
let kvPrimary = false;

jest.mock("./redis", () => ({
  redisGetChecked: jest.fn(async (key: string) =>
    redisAvailable
      ? { ok: true, value: redisStore.get(key) ?? null }
      : { ok: false },
  ),
  redisSet: jest.fn(async (key: string, value: unknown) => {
    redisStore.set(key, value);
  }),
  redisDel: jest.fn(async (keys: string[]) => {
    keys.forEach((key) => redisStore.delete(key));
  }),
  redisDelByPrefix: jest.fn(async (prefix: string) => {
    for (const key of [...redisStore.keys()]) {
      if (key.startsWith(prefix)) redisStore.delete(key);
    }
  }),
}));

jest.mock("./kv-storefront", () => ({
  STOREFRONT_CACHE_KEY_SUFFIX: "|v2",
  isKvStorefrontPrimary: jest.fn(() => kvPrimary && kvAvailable),
  kvGetChecked: jest.fn(async (key: string) =>
    kvAvailable ? { ok: true, value: kvStore.get(key) ?? null } : { ok: false },
  ),
  kvSet: jest.fn(async (key: string, value: unknown) => {
    if (kvAvailable) kvStore.set(key, value);
  }),
  kvDel: jest.fn(async (keys: string[]) => {
    keys.forEach((key) => kvStore.delete(key));
  }),
  kvDelByPrefix: jest.fn(async (prefix: string) => {
    for (const key of [...kvStore.keys()]) {
      if (key.startsWith(prefix)) kvStore.delete(key);
    }
  }),
}));

/** When set, the mocked Data Cache serves this instead of calling the loader. */
let mockDataCacheStale: unknown = undefined;

jest.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...args: unknown[]) => unknown) =>
    async (...args: unknown[]) =>
      mockDataCacheStale !== undefined ? mockDataCacheStale : fn(...args),
}));

import {
  clearStorefrontCacheEntries,
  clearStorefrontMemoryCache,
  withStorefrontCache,
} from "./storefront-cache";
import { redisGetChecked, redisSet } from "./redis";
import { kvGetChecked, kvSet } from "./kv-storefront";

describe("withStorefrontCache", () => {
  beforeEach(() => {
    clearStorefrontMemoryCache();
    redisStore.clear();
    kvStore.clear();
    redisAvailable = true;
    kvAvailable = false;
    kvPrimary = false;
    mockDataCacheStale = undefined;
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it("serves the last known-good value when the loader fails", async () => {
    const key = `test:stale:${Math.random()}`;
    let mode: "ok" | "fail" = "ok";

    const loader = jest.fn(async () => {
      if (mode === "fail") throw new Error("connection terminated");
      return { items: [1, 2, 3] };
    });

    const first = await withStorefrontCache(key, loader, { revalidate: 0 });
    expect(first).toEqual({ items: [1, 2, 3] });

    mode = "fail";
    const second = await withStorefrontCache(key, loader, { revalidate: 0 });

    expect(second).toEqual({ items: [1, 2, 3] });
  });

  it("propagates the error when no cached value exists", async () => {
    const key = `test:cold:${Math.random()}`;

    await expect(
      withStorefrontCache(
        key,
        async () => {
          throw new Error("relation does not exist");
        },
        { revalidate: 0 },
      ),
    ).rejects.toThrow("relation does not exist");
  });

  it("reuses a fresh value without calling the loader again", async () => {
    const key = `test:fresh:${Math.random()}`;
    const loader = jest.fn(async () => "value");

    await withStorefrontCache(key, loader, { revalidate: 120 });
    const second = await withStorefrontCache(key, loader, { revalidate: 120 });

    expect(second).toBe("value");
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("reloads after another instance cleared the shared entry", async () => {
    jest.useFakeTimers({ now: Date.now() });
    const key = `sf:product:${Math.random()}`;
    let version = 1;
    const loader = jest.fn(async () => version);

    await withStorefrontCache(key, loader, { revalidate: 1800 });

    version = 2;
    redisStore.clear();

    for (let i = 0; i < 3; i += 1) {
      jest.setSystemTime(Date.now() + 9_000);
      expect(await withStorefrontCache(key, loader, { revalidate: 1800 })).toBe(
        1,
      );
    }

    jest.setSystemTime(Date.now() + 5_000);
    const value = await withStorefrontCache(key, loader, { revalidate: 1800 });
    expect(value).toBe(2);
  });

  it("falls through to the Data Cache after the trust window when Redis is unavailable", async () => {
    jest.useFakeTimers({ now: Date.now() });
    const key = `sf:product:${Math.random()}`;
    const loader = jest.fn(async () => "value");

    await withStorefrontCache(key, loader, { revalidate: 1800 });
    redisAvailable = false;
    jest.setSystemTime(Date.now() + 20_000);
    await withStorefrontCache(key, loader, { revalidate: 1800 });
    expect(loader).toHaveBeenCalledTimes(1);

    jest.setSystemTime(Date.now() + 11_000);
    await withStorefrontCache(key, loader, { revalidate: 1800 });
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("clears exact keys without touching keys that share the prefix", async () => {
    const loader = jest.fn(async () => "value");
    await withStorefrontCache("sf:product:saree", loader, { revalidate: 1800 });
    await withStorefrontCache("sf:product:saree-blue", loader, {
      revalidate: 1800,
    });

    await clearStorefrontCacheEntries({ keys: ["sf:product:saree"] });

    expect(redisStore.has("sf:product:saree|v2")).toBe(false);
    expect(redisStore.has("sf:product:saree-blue|v2")).toBe(true);

    await withStorefrontCache("sf:product:saree-blue", loader, {
      revalidate: 1800,
    });
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("writes to both KV and Redis when KV is available", async () => {
    kvAvailable = true;
    kvPrimary = true;
    clearStorefrontMemoryCache();
    const key = `sf:dual:${Math.random()}`;
    const loader = jest.fn(async () => "dual");

    await withStorefrontCache(key, loader, { revalidate: 120 });

    expect(kvStore.has(`${key}|v2`)).toBe(true);
    expect(redisStore.has(`${key}|v2`)).toBe(true);
    expect(kvSet).toHaveBeenCalled();
    expect(redisSet).toHaveBeenCalled();
  });

  it("prefers KV over Redis on read when KV is primary", async () => {
    kvAvailable = true;
    kvPrimary = true;
    clearStorefrontMemoryCache();
    const key = `sf:kvhit:${Math.random()}`;
    const cacheKey = `${key}|v2`;
    kvStore.set(cacheKey, {
      __swr: 1,
      value: "from-kv",
      freshUntil: Date.now() + 60_000,
    });
    redisStore.set(cacheKey, {
      __swr: 1,
      value: "from-redis",
      freshUntil: Date.now() + 60_000,
    });

    const loader = jest.fn(async () => "from-loader");
    const value = await withStorefrontCache(key, loader, { revalidate: 120 });

    expect(value).toBe("from-kv");
    expect(loader).not.toHaveBeenCalled();
    expect(kvGetChecked).toHaveBeenCalledWith(cacheKey);
  });

  it("falls back to Redis and warms KV on KV miss", async () => {
    kvAvailable = true;
    kvPrimary = true;
    clearStorefrontMemoryCache();
    const key = `sf:warm:${Math.random()}`;
    const cacheKey = `${key}|v2`;
    redisStore.set(cacheKey, {
      __swr: 1,
      value: "from-redis",
      freshUntil: Date.now() + 60_000,
    });

    const loader = jest.fn(async () => "from-loader");
    const value = await withStorefrontCache(key, loader, { revalidate: 120 });

    expect(value).toBe("from-redis");
    expect(loader).not.toHaveBeenCalled();
    expect(redisGetChecked).toHaveBeenCalledWith(cacheKey);
    // Allow microtask for void kvSet warm
    await Promise.resolve();
    expect(kvStore.has(cacheKey)).toBe(true);
  });

  it("invalidates both KV and Redis", async () => {
    kvAvailable = true;
    kvPrimary = true;
    const key = "sf:product:clear-me";
    kvStore.set(`${key}|v2`, { v: 1 });
    redisStore.set(`${key}|v2`, { v: 1 });
    kvStore.set("sf:product:keep|v2", { v: 1 });
    redisStore.set("sf:product:keep|v2", { v: 1 });

    await clearStorefrontCacheEntries({ keys: [key] });

    expect(kvStore.has(`${key}|v2`)).toBe(false);
    expect(redisStore.has(`${key}|v2`)).toBe(false);
    expect(kvStore.has("sf:product:keep|v2")).toBe(true);
    expect(redisStore.has("sf:product:keep|v2")).toBe(true);
  });

  it("dataCache:false refills Redis from the loader, not a stale Data Cache", async () => {
    const key = `test:settings:${Math.random()}`;
    // Admin saved: Redis cleared, but the Data Cache still holds the old row.
    mockDataCacheStale = "old";
    const loader = jest.fn(async () => "new");

    expect(
      await withStorefrontCache(key, loader, {
        revalidate: 1800,
        dataCache: false,
      }),
    ).toBe("new");
    await Promise.resolve();
    expect((redisStore.get(`${key}|v2`) as { value: string }).value).toBe(
      "new",
    );

    clearStorefrontMemoryCache();
    const other = `test:products:${Math.random()}`;
    expect(await withStorefrontCache(other, loader, { revalidate: 1800 })).toBe(
      "old",
    );
  });
});
