import { NextRequest, NextResponse } from "next/server";
import { getSessionUser, isAdminUser } from "@/lib/auth/admin";
import { logServerError, publicErrorMessage } from "@/lib/api/public-error";
import { recoverSinglePhonePeOrder } from "@/lib/payments/phonepe-reconcile";

export const dynamic = "force-dynamic";

/** Admin: re-check one order against PhonePe and record the payment if captured. */
export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ orderId: string }> },
) {
  const user = await getSessionUser();
  const admin = await isAdminUser(user);
  if (!user || !admin) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const { orderId } = await context.params;

  try {
    const result = await recoverSinglePhonePeOrder(orderId);
    return NextResponse.json({
      ok: true,
      orderId: result.orderId,
      isPaid: result.isPaid,
      alreadyPaid:
        "alreadyPaid" in result ? Boolean(result.alreadyPaid) : false,
      state: result.state,
    });
  } catch (error) {
    logServerError("admin/orders/[orderId]/resync-phonepe", error);
    return NextResponse.json(
      {
        message: publicErrorMessage(
          error,
          "Could not sync payment from PhonePe.",
        ),
      },
      { status: 500 },
    );
  }
}
