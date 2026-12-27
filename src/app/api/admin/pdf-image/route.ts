import { NextRequest, NextResponse } from "next/server";
import { getSessionUser, isAdminUser } from "@/lib/auth/admin";
import { extractMediaObjectKey } from "@/lib/media/cdn-image";

export const dynamic = "force-dynamic";

const MAX_BYTES = 3 * 1024 * 1024;
const FETCH_MS = 12_000;

function isAllowedImageSrc(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  if (host.endsWith(".r2.dev")) return true;
  if (host === "media.hubsofcraftss.com") return true;
  if (host === "hub-of-craftss-media.shaarunew01.workers.dev") return true;
  if (host.endsWith(".supabase.co")) return true;
  const cdn = String(process.env.NEXT_PUBLIC_CDN_URL ?? "").trim();
  if (cdn) {
    try {
      if (new URL(cdn).hostname.toLowerCase() === host) return true;
    } catch {
      /* ignore */
    }
  }
  return extractMediaObjectKey(raw) != null;
}

/**
 * Same-origin image fetch for packing-slip PDFs.
 *
 * Browser CSP `connect-src` does not allow the public R2 host, so jsPDF's
 * fetch of product thumbs fails and the slip prints with empty boxes.
 * This route is admin-only and only proxies known media hosts.
 */
export async function GET(request: NextRequest) {
  const user = await getSessionUser();
  const admin = await isAdminUser(user);
  if (!user || !admin) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const src = request.nextUrl.searchParams.get("src")?.trim() ?? "";
  if (!src || !isAllowedImageSrc(src)) {
    return NextResponse.json(
      { message: "Invalid image source" },
      { status: 400 },
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_MS);
  try {
    const upstream = await fetch(src, {
      signal: controller.signal,
      cache: "no-store",
      redirect: "follow",
      headers: { Accept: "image/*,*/*;q=0.8" },
    });
    if (!upstream.ok) {
      return NextResponse.json({ message: "Image not found" }, { status: 404 });
    }

    const type = (upstream.headers.get("content-type") ?? "")
      .split(";")[0]
      .trim();
    if (
      type &&
      !type.startsWith("image/") &&
      type !== "application/octet-stream"
    ) {
      return NextResponse.json({ message: "Not an image" }, { status: 415 });
    }

    const bytes = new Uint8Array(await upstream.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) {
      return NextResponse.json({ message: "Image too large" }, { status: 413 });
    }

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": type.startsWith("image/") ? type : "image/png",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch {
    return NextResponse.json(
      { message: "Image fetch failed" },
      { status: 502 },
    );
  } finally {
    clearTimeout(timer);
  }
}
