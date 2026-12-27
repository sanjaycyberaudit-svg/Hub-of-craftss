/** @jest-environment node */
import { variantObjectKey } from "../../../src/lib/media/image-variants";
import worker, { type Env } from "./index";

const KEY = "uploads/upload-abc.png";
const SECRET = "test-secret-test-secret";
const ORIGIN = "https://media.example.com";

type Stored = { bytes: Uint8Array; contentType?: string };

function setup(options?: { imagesFail?: boolean }) {
  const objects = new Map<string, Stored>([
    [KEY, { bytes: new Uint8Array([1, 2, 3]), contentType: "image/png" }],
  ]);
  const cached = new Map<string, Response>();
  const transforms: number[] = [];

  (globalThis as unknown as { caches: unknown }).caches = {
    default: {
      match: async (req: Request) => cached.get(req.url)?.clone(),
      put: async (req: Request, res: Response) => {
        cached.set(req.url, res);
      },
    },
  };

  const env = {
    MEDIA_PROXY_SECRET: SECRET,
    MEDIA_BUCKET: {
      get: async (key: string) => {
        const found = objects.get(key);
        if (!found) return null;
        return {
          size: found.bytes.byteLength,
          body: new Response(found.bytes).body,
          arrayBuffer: async () => found.bytes.slice().buffer,
          httpMetadata: { contentType: found.contentType },
        };
      },
      head: async (key: string) => (objects.has(key) ? {} : null),
      put: async (
        key: string,
        value: ArrayBuffer,
        opts?: { httpMetadata?: { contentType?: string } },
      ) => {
        objects.set(key, {
          bytes: new Uint8Array(value),
          contentType: opts?.httpMetadata?.contentType,
        });
      },
      delete: async () => undefined,
    },
    IMAGES: {
      input: () => ({
        transform: ({ width }: { width?: number }) => ({
          output: async () => {
            if (options?.imagesFail) throw new Error("9422");
            transforms.push(width ?? 0);
            return {
              response: () => new Response(new Uint8Array([width! / 100])),
            };
          },
        }),
      }),
    },
  } as unknown as Env;

  return { env, objects, cached, transforms };
}

const createVariants = (env: Env, key = KEY, token = SECRET) =>
  worker.fetch(
    new Request(`${ORIGIN}/variants?key=${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );

const getImage = (env: Env, width: number) =>
  worker.fetch(new Request(`${ORIGIN}/cdn/w=${width},q=75,f=webp/${KEY}`), env);

describe("media worker image copies", () => {
  it("creates three WebP copies once and keeps the original", async () => {
    const { env, objects, transforms } = setup();

    const first = await createVariants(env);
    expect(await first.json()).toEqual({ ok: true, created: [400, 800, 1600] });
    expect(objects.get(variantObjectKey(KEY, 800))?.contentType).toBe(
      "image/webp",
    );
    expect([...objects.get(KEY)!.bytes]).toEqual([1, 2, 3]);

    const second = await createVariants(env);
    expect(await second.json()).toEqual({ ok: true, created: [] });
    expect(transforms).toEqual([400, 800, 1600]);
  });

  it("rejects callers without the server secret", async () => {
    const { env, transforms } = setup();
    expect((await createVariants(env, KEY, "wrong")).status).toBe(401);
    expect((await createVariants(env, KEY, "uv1.1.a.b")).status).toBe(401);
    expect(transforms).toEqual([]);
  });

  it("rejects staging, SVG and non-upload keys", async () => {
    const { env } = setup();
    for (const key of [
      "uploads/staging/a.png",
      "uploads/logo.svg",
      "private/a.png",
    ]) {
      expect((await createVariants(env, key)).status).toBe(400);
    }
  });

  it("serves the matching copy with a one-year cache", async () => {
    const { env } = setup();
    await createVariants(env);

    const res = await getImage(env, 800);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(res.headers.get("x-hoc-cdn-variant")).toBe("w=800");
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([8]);
  });

  it("serves the original when there is no copy, without a transform", async () => {
    const { env, transforms } = setup();
    const res = await getImage(env, 800);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-hoc-cdn-fallback")).toBe("original");
    expect(res.headers.get("cache-control")).toContain("max-age=3600");
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([1, 2, 3]);
    expect(transforms).toEqual([]);
  });

  it("never reuses a cached 400px image for a larger size", async () => {
    const { env, cached } = setup();
    cached.set(
      `${ORIGIN}/cdn/w=400,q=75,f=webp/${KEY}`,
      new Response(new Uint8Array([4])),
    );
    const large = await getImage(env, 1600);
    expect([...new Uint8Array(await large.arrayBuffer())]).toEqual([1, 2, 3]);
    const small = await getImage(env, 400);
    expect([...new Uint8Array(await small.arrayBuffer())]).toEqual([4]);
  });

  it("still serves the original when Cloudflare Images fails", async () => {
    const { env } = setup({ imagesFail: true });
    expect((await createVariants(env)).status).toBe(502);
    expect((await getImage(env, 400)).status).toBe(200);
  });
});
