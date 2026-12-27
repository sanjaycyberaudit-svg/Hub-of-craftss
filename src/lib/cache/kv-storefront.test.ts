/**
 * @jest-environment node
 */

const store = new Map<string, string>();

const mockNs = {
  get: jest.fn(async (key: string, options?: { type: "json" }) => {
    const raw = store.get(key);
    if (raw === undefined) return null;
    if (options?.type === "json") return JSON.parse(raw);
    return raw;
  }),
  put: jest.fn(async (key: string, value: string) => {
    store.set(key, value);
  }),
  delete: jest.fn(async (key: string) => {
    store.delete(key);
  }),
  list: jest.fn(
    async (options?: { prefix?: string; cursor?: string; limit?: number }) => {
      const prefix = options?.prefix ?? "";
      const keys = [...store.keys()]
        .filter((name) => name.startsWith(prefix))
        .map((name) => ({ name }));
      return { keys, list_complete: true };
    },
  ),
};

let bindingEnabled = true;

jest.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    if (!bindingEnabled) throw new Error("no context");
    return { env: { STOREFRONT_CACHE: mockNs } };
  },
}));

import {
  isKvStorefrontCacheEnabled,
  isKvStorefrontPrimary,
  kvDel,
  kvDelByPrefix,
  kvGetChecked,
  kvSet,
} from "./kv-storefront";

describe("kv-storefront", () => {
  beforeEach(() => {
    store.clear();
    bindingEnabled = true;
    jest.clearAllMocks();
    delete process.env.STOREFRONT_CACHE_PRIMARY;
  });

  it("get/set round-trips JSON", async () => {
    expect(isKvStorefrontCacheEnabled()).toBe(true);
    expect(isKvStorefrontPrimary()).toBe(true);

    await kvSet("sf:test|v2", { __swr: 1, value: "hi", freshUntil: 1 }, 120);
    const read = await kvGetChecked<{ value: string }>("sf:test|v2");
    expect(read).toEqual({
      ok: true,
      value: { __swr: 1, value: "hi", freshUntil: 1 },
    });
  });

  it("STOREFRONT_CACHE_PRIMARY=redis disables KV as primary", () => {
    process.env.STOREFRONT_CACHE_PRIMARY = "redis";
    expect(isKvStorefrontCacheEnabled()).toBe(true);
    expect(isKvStorefrontPrimary()).toBe(false);
  });

  it("deletes exact keys and by prefix", async () => {
    await kvSet("sf:product:a|v2", { a: 1 }, 120);
    await kvSet("sf:product:b|v2", { b: 1 }, 120);
    await kvSet("sf:other|v2", { o: 1 }, 120);

    await kvDel(["sf:product:a|v2"]);
    expect(await kvGetChecked("sf:product:a|v2")).toEqual({
      ok: true,
      value: null,
    });

    await kvDelByPrefix("sf:product:");
    expect(await kvGetChecked("sf:product:b|v2")).toEqual({
      ok: true,
      value: null,
    });
    expect(await kvGetChecked("sf:other|v2")).toEqual({
      ok: true,
      value: { o: 1 },
    });
  });

  it("reports unavailable and no-ops when binding is missing", async () => {
    bindingEnabled = false;
    expect(isKvStorefrontCacheEnabled()).toBe(false);
    expect(await kvGetChecked("x")).toEqual({ ok: false });
    await expect(kvSet("x", { a: 1 }, 60)).resolves.toBeUndefined();
    await expect(kvDel(["x"])).resolves.toBeUndefined();
    await expect(kvDelByPrefix("x")).resolves.toBeUndefined();
  });
});
