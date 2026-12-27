import { resolvePaymentReturnPath } from "@/lib/auth/order-access";
import { syncPhonePeOrderPayment } from "@/lib/payments/orderPaymentSync";
import db from "@/lib/supabase/db";
import { orders } from "@/lib/supabase/schema";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

const REDIRECT_SYNC_ATTEMPTS = 3;
const REDIRECT_SYNC_DELAY_MS = 1500;

export async function GET(request: NextRequest) {
  const orderId = request.nextUrl.searchParams.get("orderId")?.trim() ?? "";
  const token = request.nextUrl.searchParams.get("token");
  const merchantTransactionId =
    request.nextUrl.searchParams.get("merchantTransactionId") ||
    request.nextUrl.searchParams.get("transactionId");

  if (!orderId && !merchantTransactionId) {
    return NextResponse.redirect(new URL("/orders", request.url));
  }

  let resolvedOrderId = orderId;

  // PhonePe can still report PENDING for a few seconds after the customer is
  // sent back, and a single transient error must not leave a paid order
  // unpaid. Retry briefly; the reconciliation cron is the durable backstop if
  // all attempts here are inconclusive.
  for (let attempt = 1; attempt <= REDIRECT_SYNC_ATTEMPTS; attempt += 1) {
    try {
      const syncResult = await syncPhonePeOrderPayment({
        orderId: orderId || undefined,
        merchantTransactionId: merchantTransactionId ?? undefined,
      });
      resolvedOrderId = syncResult.orderId;

      const settled = syncResult.isPaid || syncResult.state === "FAILED";
      if (settled) break;
    } catch (error) {
      console.error(
        `[phonepe] redirect sync failed (attempt ${attempt}/${REDIRECT_SYNC_ATTEMPTS}):`,
        error,
      );
    }

    if (attempt < REDIRECT_SYNC_ATTEMPTS) {
      await new Promise((resolve) =>
        setTimeout(resolve, REDIRECT_SYNC_DELAY_MS),
      );
    }
  }

  if (!resolvedOrderId) {
    return NextResponse.redirect(new URL("/orders", request.url));
  }

  const order = await db.query.orders.findFirst({
    where: eq(orders.id, resolvedOrderId),
  });

  if (!order) {
    return NextResponse.redirect(new URL("/orders", request.url));
  }

  // Never mint a token here — only honor the checkout-issued HMAC on redirectUrl.
  const redirectPath = resolvePaymentReturnPath({
    orderId: order.id,
    createdAt: order.createdAt,
    token,
  });

  return NextResponse.redirect(new URL(redirectPath, request.url));
}
