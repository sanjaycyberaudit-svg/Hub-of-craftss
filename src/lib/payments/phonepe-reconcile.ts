import db from "@/lib/supabase/db";
import { orders } from "@/lib/supabase/schema";
import { syncPhonePeOrderPayment } from "@/lib/payments/orderPaymentSync";
import { isPhonePeRecoveryDue } from "@/lib/payments/phonepe-recovery-schedule";
import { and, desc, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";

/** Unpaid orders loaded per run before the age-based due filter (cheap DB read). */
const RECOVERY_CANDIDATE_POOL = 300;

export type PhonePeReconcileResult = {
  scanned: number;
  /** Candidates skipped this run because their age-based re-check is not due yet. */
  notDue: number;
  recoveredPaid: number;
  alreadyPaid: number;
  failed: number;
  stillPending: number;
  errors: Array<{ orderId: string; message: string }>;
  recoveredOrderIds: string[];
};

/**
 * Safety net for PhonePe payments.
 *
 * A PhonePe payment is normally recorded when the customer's browser returns
 * to /api/phonepe/redirect or when PhonePe calls the webhook. Both can fail
 * to happen (customer closes the UPI app / tab, webhook not configured, a
 * transient error). The money is then captured at PhonePe while our order
 * stays `unpaid` forever.
 *
 * This asks PhonePe for the real status of recent unpaid PhonePe orders and
 * runs the exact same guarded sync used by redirect/webhook, so:
 *  - COMPLETED -> order marked paid once + all side effects (idempotent)
 *  - FAILED    -> order canceled
 *  - PENDING   -> left alone (the 20 minute payment window may still be open)
 *
 * Re-check frequency drops with order age (see phonepe-recovery-schedule), so
 * late captures are still found within the lookback without hammering
 * PhonePe. Amount mismatches are still held for manual review by the sync.
 */
export async function reconcilePendingPhonePeOrders(options?: {
  /** How far back to look for unpaid orders (days, 1-60). */
  lookbackDays?: number;
  /** Skip orders younger than this so we don't race a customer mid-payment. */
  minAgeMinutes?: number;
  limit?: number;
  /** Check exactly these orders (ignores lookback and the age-based schedule). */
  orderIds?: string[];
  /** Ignore the age-based schedule and check every candidate now. */
  force?: boolean;
  nowMs?: number;
}): Promise<PhonePeReconcileResult> {
  const lookbackDays = Math.max(1, Math.min(options?.lookbackDays ?? 14, 60));
  const minAgeMinutes = Math.max(0, options?.minAgeMinutes ?? 3);
  const limit = Math.max(1, Math.min(options?.limit ?? 40, 100));
  const nowMs = options?.nowMs ?? Date.now();

  const specificIds = (options?.orderIds ?? [])
    .map((id) => String(id ?? "").trim())
    .filter(Boolean);

  const pool =
    specificIds.length > 0
      ? await db
          .select({
            id: orders.id,
            createdAt: orders.createdAt,
            merchantTransactionId: orders.phonepe_merchant_transaction_id,
          })
          .from(orders)
          .where(
            and(
              eq(orders.payment_status, "unpaid"),
              inArray(orders.id, specificIds),
            ),
          )
          .orderBy(desc(orders.createdAt))
          .limit(limit)
      : await db
          .select({
            id: orders.id,
            createdAt: orders.createdAt,
            merchantTransactionId: orders.phonepe_merchant_transaction_id,
          })
          .from(orders)
          .where(
            and(
              eq(orders.payment_status, "unpaid"),
              isNotNull(orders.phonepe_merchant_transaction_id),
              gte(
                orders.createdAt,
                new Date(nowMs - lookbackDays * 24 * 60 * 60 * 1000),
              ),
              lte(
                orders.createdAt,
                new Date(nowMs - minAgeMinutes * 60 * 1000),
              ),
            ),
          )
          .orderBy(desc(orders.createdAt))
          .limit(RECOVERY_CANDIDATE_POOL);

  const due =
    specificIds.length > 0 || options?.force
      ? pool
      : pool.filter((order) =>
          isPhonePeRecoveryDue({
            orderId: order.id,
            createdAt: order.createdAt,
            nowMs,
          }),
        );
  const candidates = due.slice(0, limit);

  const result: PhonePeReconcileResult = {
    scanned: candidates.length,
    notDue: pool.length - due.length,
    recoveredPaid: 0,
    alreadyPaid: 0,
    failed: 0,
    stillPending: 0,
    errors: [],
    recoveredOrderIds: [],
  };

  // Sequential on purpose: each sync is a gateway call plus DB writes, and
  // this must stay gentle on the Worker and on PhonePe's rate limits.
  for (const candidate of candidates) {
    try {
      const synced = await syncPhonePeOrderPayment({
        orderId: candidate.id,
        merchantTransactionId:
          candidate.merchantTransactionId ?? `ORD_${candidate.id}`,
      });

      if ("alreadyPaid" in synced && synced.alreadyPaid) {
        result.alreadyPaid += 1;
      } else if (synced.isPaid) {
        result.recoveredPaid += 1;
        result.recoveredOrderIds.push(candidate.id);
        console.warn(
          `[phonepe-reconcile] recovered paid order ${candidate.id} (gateway COMPLETED, was unpaid)`,
        );
      } else if (synced.state === "FAILED") {
        result.failed += 1;
      } else {
        result.stillPending += 1;
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message.slice(0, 300) : String(error);
      console.error(
        `[phonepe-reconcile] sync failed for order ${candidate.id}:`,
        error,
      );
      result.errors.push({ orderId: candidate.id, message });
    }
  }

  return result;
}

/** Single-order manual recovery (admin "resync from PhonePe"). */
export async function recoverSinglePhonePeOrder(orderId: string) {
  const id = String(orderId ?? "").trim();
  if (!id) throw new Error("Order id is required");

  const order = await db.query.orders.findFirst({
    where: eq(orders.id, id),
  });
  if (!order) throw new Error("Order not found");

  const merchantTransactionId =
    order.phonepe_merchant_transaction_id ?? `ORD_${order.id}`;

  return syncPhonePeOrderPayment({
    orderId: order.id,
    merchantTransactionId,
  });
}
