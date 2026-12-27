import { reconcilePendingPhonePeOrders } from "@/lib/payments/phonepe-reconcile";
import { NextRequest, NextResponse } from "next/server";

function isAuthorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;

  const authHeader = request.headers.get("authorization")?.trim() ?? "";
  if (authHeader === `Bearer ${secret}`) return true;

  return request.headers.get("x-cron-secret")?.trim() === secret;
}

function readPositiveNumber(value: string | null): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json(
      { ok: false, message: "Unauthorized" },
      { status: 401 },
    );
  }

  const params = request.nextUrl.searchParams;

  try {
    const orderIds = (params.get("orderIds") ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    const result = await reconcilePendingPhonePeOrders({
      lookbackDays: readPositiveNumber(params.get("lookbackDays")),
      minAgeMinutes: readPositiveNumber(params.get("minAgeMinutes")),
      limit: readPositiveNumber(params.get("limit")),
      orderIds: orderIds.length > 0 ? orderIds : undefined,
      force: params.get("force") === "1",
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error("[cron] reconcile-phonepe-payments failed:", error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  return GET(request);
}
