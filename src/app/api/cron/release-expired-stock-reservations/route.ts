import { sweepExpiredStockReservationsIfEnabled } from "@/lib/orders/lazy-stock-reservation-sweep";
import { reconcilePendingPhonePeOrders } from "@/lib/payments/phonepe-reconcile";
import { NextRequest, NextResponse } from "next/server";

function isAuthorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;

  const authHeader = request.headers.get("authorization")?.trim() ?? "";
  if (authHeader === `Bearer ${secret}`) return true;

  return request.headers.get("x-cron-secret")?.trim() === secret;
}

export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json(
      { ok: false, message: "Unauthorized" },
      { status: 401 },
    );
  }

  try {
    // Never release a stock hold for an order that PhonePe actually captured
    // money for: confirm the real gateway status first, then release.
    const reconcile = await reconcilePendingPhonePeOrders().catch((error) => {
      console.error("[cron] phonepe reconcile before release failed:", error);
      return null;
    });
    // Same guarded sweep the in-request path uses: does nothing unless stock
    // control is enabled (otherwise there are no holds, and releasing would
    // add stock that was never removed).
    const sweep = await sweepExpiredStockReservationsIfEnabled({ force: true });
    return NextResponse.json({
      ok: true,
      ran: sweep.ran,
      skippedReason: sweep.skippedReason ?? null,
      scanned: sweep.scanned ?? 0,
      released: sweep.released ?? 0,
      phonepeRecovered: reconcile?.recoveredPaid ?? 0,
    });
  } catch (error) {
    console.error("[cron] release-expired-stock-reservations failed:", error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  return GET(request);
}
