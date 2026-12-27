/**
 * HOC shop hostname on Cloudflare → app origin.
 *
 * Primary: OpenNext Worker `hub-of-craftss` (service binding) — same Supabase DB.
 * Backup: Vercel (`hubs-of-craftss-project.vercel.app`) via ORIGIN_MODE=vercel.
 * Note: Vercel is currently 402 DEPLOYMENT_DISABLED — keep ORIGIN_MODE=cloudflare.
 *
 * Production edge cache (industry-safe):
 * - Cache public catalog HTML + public storefront APIs (short TTL)
 * - Never cache cart / checkout / auth / account / admin
 * - Bypass when Supabase auth cookies or Authorization are present
 * - Never store responses that Set-Cookie
 *
 * X-HOC-Cache: HIT | MISS | BYPASS
 * X-HOC-Origin: cloudflare | vercel
 */
type ShopEdgeEnv = {
  /** cloudflare (default) | vercel — flip + redeploy shop-edge to roll back. */
  ORIGIN_MODE?: string;
  CRON_SECRET?: string;
  /** Service binding to OpenNext Worker `hub-of-craftss`. */
  APP?: Fetcher;
};

const APEX = "hubsofcraftss.com";
const WWW = "www.hubsofcraftss.com";
/** Keep warm as one-step backup; do not delete the Vercel project. */
const VERCEL_BACKUP_ORIGIN = "https://hubs-of-craftss-project.vercel.app";
const CF_PARALLEL_HOST = "cf.hubsofcraftss.com";

/** Fallback TTL when origin omits s-maxage (seconds). */
const DEFAULT_HTML_S_MAXAGE = 120;
/** Rarely changing info pages (payment, shipping, policies). */
const DEFAULT_STATIC_HTML_S_MAXAGE = 600;
const DEFAULT_API_S_MAXAGE = 120;
/** Hard ceiling for catalog HTML / APIs. */
const MAX_S_MAXAGE = 300;
/** Hard ceiling for static info HTML only. */
const MAX_STATIC_HTML_S_MAXAGE = 900;

const SIZE_CONFIG_PATH = "/api/products/size-config";

const HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
  "cf-connecting-ip",
  "cf-ipcountry",
  "cf-ray",
  "cf-visitor",
  "cf-ew-via",
  "cdn-loop",
]);

/** Paths that must never be served from shared edge cache. */
const PRIVATE_PREFIXES = [
  "/cart",
  "/orders",
  "/wish-list",
  "/setting",
  "/sign-in",
  "/sign-up",
  "/forgot-password",
  "/reset-password",
  "/auth/",
  "/admin",
  "/api/admin",
  "/api/cart",
  "/api/checkout",
  "/api/create-checkout-session",
  "/api/orders",
  "/api/cashfree",
  "/api/razorpay",
  "/api/phonepe",
  "/api/cron",
  "/api/storefront/welcome-offer",
] as const;

// Routes that exist in the HOC app (src/app/api/cron/*). Order matters:
// PhonePe reconciliation records captured-but-unrecorded payments first, then
// the stock sweep (which also reconciles before it releases any hold).
const CRON_JOBS: ReadonlyArray<{ path: string; everyMinutes: number }> = [
  { path: "/api/cron/reconcile-phonepe-payments", everyMinutes: 5 },
  { path: "/api/cron/release-expired-stock-reservations", everyMinutes: 15 },
];

function originMode(env: ShopEdgeEnv): "cloudflare" | "vercel" {
  return env.ORIGIN_MODE?.trim().toLowerCase() === "vercel"
    ? "vercel"
    : "cloudflare";
}

function copyHeaders(source: Headers, extra?: Record<string, string>): Headers {
  const headers = new Headers();
  source.forEach((value, key) => {
    if (!HOP.has(key.toLowerCase())) headers.set(key, value);
  });
  if (extra) {
    for (const [key, value] of Object.entries(extra)) headers.set(key, value);
  }
  return headers;
}

function rewriteLocation(value: string, incomingHost: string): string {
  try {
    const url = new URL(value, `https://${incomingHost}`);
    if (
      url.hostname === "hubs-of-craftss-project.vercel.app" ||
      url.hostname === CF_PARALLEL_HOST ||
      url.hostname.endsWith(".vercel.app") ||
      url.hostname.endsWith(".workers.dev")
    ) {
      url.protocol = "https:";
      url.hostname = incomingHost === WWW ? APEX : incomingHost;
    }
    return url.toString();
  } catch {
    return value;
  }
}

function hasSupabaseAuthCookie(cookieHeader: string | null): boolean {
  if (!cookieHeader) return false;
  return /(?:^|;\s*)sb-[^=;\s]+-auth-token=/.test(cookieHeader);
}

function isPrivatePath(pathname: string): boolean {
  const path = pathname.toLowerCase();
  return PRIVATE_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(prefix),
  );
}

const STATIC_INFO_PATHS = new Set([
  "/about",
  "/contact",
  "/faq",
  "/shipping-returns",
  "/privacy-policy",
  "/payment-methods",
  "/store-policy",
  "/terms-and-conditions",
  "/terms-of-use",
]);

function isStaticInfoHtmlPath(pathname: string): boolean {
  return STATIC_INFO_PATHS.has(pathname.toLowerCase());
}

function isStaticAssetPath(pathname: string): boolean {
  const path = pathname.toLowerCase();
  if (path.startsWith("/_next/")) return true;
  if (path.startsWith("/images/") || path.startsWith("/fonts/")) return true;
  if (path === "/favicon.ico" || path.startsWith("/favicon.")) return true;
  return /\.(?:png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot|mp4|webm|pdf|txt|xml|map)$/i.test(
    path,
  );
}

function isPublicHtmlPath(pathname: string): boolean {
  if (isPrivatePath(pathname)) return false;
  if (pathname.startsWith("/api/")) return false;
  // Never edge-cache static binaries / Next assets — `.text()` would corrupt them.
  if (isStaticAssetPath(pathname)) return false;
  return true;
}

function isPublicStorefrontApi(pathname: string): boolean {
  const path = pathname.toLowerCase();
  if (path === SIZE_CONFIG_PATH || path.startsWith(`${SIZE_CONFIG_PATH}?`)) {
    return true;
  }
  return (
    path.startsWith("/api/products") ||
    path.startsWith("/api/collections") ||
    path.startsWith("/api/search") ||
    path.startsWith("/api/storefront")
  );
}

function isCacheableGet(request: Request, incoming: URL): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  if (request.headers.get("authorization")) return false;
  if (hasSupabaseAuthCookie(request.headers.get("cookie"))) return false;
  if (isPrivatePath(incoming.pathname)) return false;
  return (
    isPublicHtmlPath(incoming.pathname) ||
    isPublicStorefrontApi(incoming.pathname)
  );
}

function parseSMaxAge(
  cacheControl: string | null,
  fallback: number,
  max: number,
): number {
  if (!cacheControl) return fallback;
  const lower = cacheControl.toLowerCase();
  if (lower.includes("private") || lower.includes("no-store")) return 0;
  const match = /s-maxage\s*=\s*(\d+)/i.exec(cacheControl);
  if (!match) return fallback;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(value, max);
}

function resolveEdgeTtl(pathname: string, cacheControl: string | null): number {
  if (isPublicStorefrontApi(pathname)) {
    return parseSMaxAge(cacheControl, DEFAULT_API_S_MAXAGE, MAX_S_MAXAGE);
  }
  if (isStaticInfoHtmlPath(pathname)) {
    const parsed = parseSMaxAge(
      cacheControl,
      DEFAULT_STATIC_HTML_S_MAXAGE,
      MAX_STATIC_HTML_S_MAXAGE,
    );
    if (parsed <= 0) return DEFAULT_STATIC_HTML_S_MAXAGE;
    return Math.max(parsed, DEFAULT_STATIC_HTML_S_MAXAGE);
  }
  if (isPublicHtmlPath(pathname)) {
    const parsed = parseSMaxAge(
      cacheControl,
      DEFAULT_HTML_S_MAXAGE,
      MAX_S_MAXAGE,
    );
    if (parsed > 0) return parsed;
    return DEFAULT_HTML_S_MAXAGE;
  }
  return 0;
}

function withCacheHeader(response: Response, value: string): Response {
  const headers = new Headers(response.headers);
  headers.set("X-HOC-Cache", value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function withOriginHeader(
  response: Response,
  mode: "cloudflare" | "vercel",
): Response {
  const headers = new Headers(response.headers);
  headers.set("X-HOC-Origin", mode);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function normalizeCacheKeyUrl(incoming: URL): URL {
  const key = new URL(incoming.toString());
  key.hostname = APEX;
  key.protocol = "https:";
  key.hash = "";
  // Bump when origin switches so old Vercel-edged HTML is not reused.
  // Bump when HTML cache shape / origin changes so stale edge HTML is dropped.
  key.searchParams.set("_hoc_edge", "cf5");
  return key;
}

async function fetchOrigin(
  request: Request,
  incoming: URL,
  host: string,
  env: ShopEdgeEnv,
): Promise<Response> {
  const mode = originMode(env);
  const headers = copyHeaders(request.headers, {
    "X-Forwarded-Host": APEX,
    "X-Forwarded-Proto": "https",
  });
  // Always present as apex to OpenNext / Next middleware (service binding).
  headers.set("Host", APEX);
  headers.delete("accept-encoding");

  const init: RequestInit = {
    method: request.method,
    headers,
    redirect: "manual",
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = request.body;
  }

  let upstream: Response;
  if (mode === "cloudflare" && env.APP) {
    const appUrl = new URL(
      incoming.pathname + incoming.search,
      `https://${APEX}`,
    );
    // Fresh Request so url.host === hubsofcraftss.com (avoids workers.dev Host loops).
    upstream = await env.APP.fetch(
      new Request(appUrl.toString(), {
        method: init.method,
        headers,
        body: init.body,
        redirect: "manual",
      }),
    );
  } else {
    const backup = new URL(
      incoming.pathname + incoming.search,
      VERCEL_BACKUP_ORIGIN,
    );
    upstream = await fetch(backup, init);
  }

  const outHeaders = copyHeaders(upstream.headers);
  const location = outHeaders.get("location");
  if (location) {
    outHeaders.set("location", rewriteLocation(location, host));
  }
  if (
    (outHeaders.get("x-robots-tag") || "").toLowerCase().includes("noindex")
  ) {
    outHeaders.delete("x-robots-tag");
  }
  outHeaders.set("X-HOC-Origin", mode);

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: outHeaders,
  });
}

async function handleCachedGet(
  request: Request,
  incoming: URL,
  host: string,
  env: ShopEdgeEnv,
): Promise<Response> {
  const cache = caches.default;
  const cacheKeyUrl = normalizeCacheKeyUrl(incoming);
  const cacheKey = new Request(cacheKeyUrl.toString(), { method: "GET" });

  const cached = await cache.match(cacheKey);
  if (cached) {
    return withOriginHeader(withCacheHeader(cached, "HIT"), originMode(env));
  }

  const upstream = await fetchOrigin(request, incoming, host, env);
  const cacheControl = upstream.headers.get("cache-control");
  const sMaxAge = resolveEdgeTtl(incoming.pathname, cacheControl);
  const contentType = (
    upstream.headers.get("content-type") || ""
  ).toLowerCase();
  const isTextCacheable =
    contentType.includes("text/html") ||
    contentType.includes("application/json") ||
    contentType.includes("application/xml") ||
    contentType.includes("text/plain");

  if (
    upstream.status !== 200 ||
    sMaxAge <= 0 ||
    upstream.headers.has("set-cookie") ||
    !isTextCacheable
  ) {
    return withCacheHeader(upstream, "BYPASS");
  }

  // Binary-safe: never `.text()` — that UTF-8-mangles PNGs into U+FFFD garbage.
  const body = await upstream.clone().arrayBuffer();
  if (body.byteLength === 0) {
    return withCacheHeader(upstream, "BYPASS");
  }

  if (body.byteLength > 1_500_000) {
    return withCacheHeader(upstream, "BYPASS");
  }

  const storeHeaders = new Headers(upstream.headers);
  storeHeaders.delete("set-cookie");
  storeHeaders.set(
    "Cache-Control",
    `public, s-maxage=${sMaxAge}, stale-while-revalidate=${sMaxAge * 2}`,
  );
  storeHeaders.set("X-HOC-Cache", "MISS");
  storeHeaders.set("X-HOC-Origin", originMode(env));

  const toStore = new Response(body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: storeHeaders,
  });

  await cache.put(cacheKey, toStore.clone());
  return toStore;
}

async function runCronJobs(
  env: ShopEdgeEnv,
  scheduledMinute: number,
): Promise<void> {
  const secret = env.CRON_SECRET?.trim();
  if (!secret) {
    console.error("[hub-shop-edge] CRON_SECRET missing; skip scheduled jobs");
    return;
  }

  for (const job of CRON_JOBS) {
    if (scheduledMinute % job.everyMinutes !== 0) continue;
    try {
      const request = new Request(`https://${APEX}${job.path}`, {
        method: "GET",
        headers: {
          Host: APEX,
          "X-Forwarded-Host": APEX,
          "X-Forwarded-Proto": "https",
          Authorization: `Bearer ${secret}`,
          "x-cron-secret": secret,
        },
      });
      const response = await fetchOrigin(
        request,
        new URL(request.url),
        APEX,
        env,
      );
      const text = await response.text();
      console.log(
        `[hub-shop-edge] cron ${job.path} → ${response.status} ${text.slice(0, 160)}`,
      );
    } catch (error) {
      console.error(`[hub-shop-edge] cron ${job.path} failed:`, error);
    }
  }
}

export default {
  async fetch(request: Request, env: ShopEdgeEnv): Promise<Response> {
    const incoming = new URL(request.url);
    const host = incoming.hostname.toLowerCase();

    if (incoming.protocol === "http:") {
      incoming.protocol = "https:";
      return Response.redirect(incoming.toString(), 308);
    }

    if (host === WWW) {
      incoming.hostname = APEX;
      incoming.protocol = "https:";
      return Response.redirect(incoming.toString(), 308);
    }

    if (isCacheableGet(request, incoming)) {
      return handleCachedGet(request, incoming, host, env);
    }

    const upstream = await fetchOrigin(request, incoming, host, env);
    return withCacheHeader(upstream, "BYPASS");
  },

  async scheduled(
    controller: ScheduledController,
    env: ShopEdgeEnv,
  ): Promise<void> {
    const minute = new Date(controller.scheduledTime).getUTCMinutes();
    await runCronJobs(env, minute);
  },
};
