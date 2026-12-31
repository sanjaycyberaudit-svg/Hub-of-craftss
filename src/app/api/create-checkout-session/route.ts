import { publicErrorMessage } from "@/lib/api/public-error";
import { checkCheckoutRateLimit, getRequestIp } from "@/lib/auth/rate-limit";
import {
  buildCheckoutLineItems,
  buildCheckoutLinePricingRecord,
  calcCheckoutSubtotal,
} from "@/lib/checkout/build-checkout-lines";
import { resolveOrderUserId } from "@/lib/orders/resolve-order-user-id";
import { selectActiveOfferCodes } from "@/lib/offers/welcome-code";
import { resolveOfferDiscount } from "@/lib/offers/welcome-banner-offer";
import { resolveCheckoutPaymentEnvironment } from "@/lib/orders/checkout-environment";
import { mergePaymentMeta } from "@/lib/orders/payment-meta";
import {
  releaseStockReservation,
  reserveStockInTransaction,
  extendStockReservationExpiry,
  shouldReserveStockAtCheckout,
  StockReservationError,
} from "@/lib/orders/stock-reservation";
import { sweepExpiredStockReservationsIfEnabled } from "@/lib/orders/lazy-stock-reservation-sweep";
import type { CartItems } from "@/features/carts";
import { createPhonePePayment } from "@/lib/payments/phonepe";
import { createCashfreePayment } from "@/lib/payments/cashfree";
import { validatePaymentSessionId } from "@/lib/payments/cashfree-standards";
import { resolveCheckoutPaymentProvider } from "@/lib/payments/resolve-checkout-provider";
import {
  findChoiceInGroup,
  getActiveOptionGroups,
  getProductOptionDisplayName,
  getProductSizeConfigsByProductIds,
  getVisibleGroupOptions,
  getVisibleOptionGroups,
  isOptionInStock,
  resolveOptionSelections,
} from "@/lib/products/sizeConfig";
import { isProductOutOfStock } from "@/lib/products/stock";
import { withRetry } from "@/lib/resilience";
import db from "@/lib/supabase/db";
import { address, medias, orderLines, orders } from "@/lib/supabase/schema";
import { totalWeightForShipping } from "@/lib/courier/calculate";
import {
  calculateCourierCharge,
  buildCheckoutMoneyTotals,
  getCashfreeConfig,
  getIntegrationSetting,
  getPhonePeConfig,
  INTEGRATION_KEYS,
  resolveCourierChargesConfig,
  resolveOfferCodesConfig,
} from "@/lib/integrations/settings";
import { createOrderAccessToken } from "@/lib/auth/order-access";
import { eq, inArray } from "drizzle-orm";

import { createRouteHandlerClient } from "@supabase/auth-helpers-nextjs";

import { cookies } from "next/headers";
import { after, NextResponse } from "next/server";
import { invalidateProductCaches } from "@/lib/cache/invalidate-storefront";
import { z } from "zod";

const shippingSchema = z.object({
  addressId: z.string().min(1),
  fullName: z.string().min(2),
  email: z.string().email(),
  mobile: z.string().min(10),
  state: z.string().min(1),
});

const orderProductsSchema = z.object({
  orderProducts: z.record(
    z.object({
      quantity: z.number().min(1),
      size: z.string().trim().max(24).optional(),
      selections: z.record(z.string().trim().max(24)).optional(),
    }),
  ),
  guest: z.boolean(),
  shipping: shippingSchema,
  promoCode: z.string().trim().optional().nullable(),
});

type OrderProducts = CartItems;

export async function POST(request: Request) {
  const checkoutLimit = await checkCheckoutRateLimit(
    getRequestIp(request.headers),
  );
  if (checkoutLimit.limited) {
    return NextResponse.json(
      {
        message:
          "Too many checkout attempts. Please wait a minute and try again.",
      },
      { status: 429 },
    );
  }

  const payload = await request.json().catch(() => null);

  const validation = orderProductsSchema.safeParse(payload ?? {});
  const supabase = createRouteHandlerClient({ cookies });

  if (!validation.success)
    return NextResponse.json(
      { message: "Invalid checkout data." },
      { status: 400 },
    );

  const checkout = validation.data;

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Every checkout must reference an address the caller is allowed to use:
  // account checkouts require the signed-in user's own address, and guest
  // checkouts may only use unowned (guest-created) addresses. Without this,
  // anyone could bind another customer's saved address to an order and read
  // their PII from the order page.
  const [shippingAddress] = await db
    .select({ id: address.id, ownerId: address.userProfileId })
    .from(address)
    .where(eq(address.id, checkout.shipping.addressId))
    .limit(1);

  if (!shippingAddress) {
    return NextResponse.json(
      { message: "Shipping address not found. Please re-enter your address." },
      { status: 400 },
    );
  }

  if (!checkout.guest) {
    if (!user) {
      return NextResponse.json(
        { message: "Sign in required for account checkout." },
        { status: 401 },
      );
    }

    if (shippingAddress.ownerId !== user.id) {
      return NextResponse.json(
        { message: "Invalid shipping address for this account." },
        { status: 403 },
      );
    }
  } else if (
    shippingAddress.ownerId !== null &&
    shippingAddress.ownerId !== user?.id
  ) {
    return NextResponse.json(
      { message: "Invalid shipping address for guest checkout." },
      { status: 403 },
    );
  }

  let createdOrderId: string | null = null;

  try {
    const [
      cashfreeConfig,
      phonePeConfig,
      cashfreeSetting,
      phonepeSetting,
      courierConfig,
      offerCodesConfig,
    ] = await Promise.all([
      getCashfreeConfig(),
      getPhonePeConfig(),
      getIntegrationSetting(INTEGRATION_KEYS.cashfree),
      getIntegrationSetting(INTEGRATION_KEYS.phonepe),
      resolveCourierChargesConfig(),
      resolveOfferCodesConfig(),
    ]);
    const stockControlSetting = await getIntegrationSetting(
      INTEGRATION_KEYS.stockControl,
    );

    if (stockControlSetting?.isEnabled) {
      await sweepExpiredStockReservationsIfEnabled({
        force: true,
        stockControlEnabled: true,
      });
    }

    if (cashfreeSetting?.isEnabled && !cashfreeConfig) {
      return NextResponse.json(
        {
          message:
            "Cashfree is enabled but configuration is incomplete. Update Client ID, Secret, Base URL and API version in Admin settings.",
        },
        { status: 400 },
      );
    }

    if (phonepeSetting?.isEnabled && !phonePeConfig) {
      return NextResponse.json(
        {
          message:
            "PhonePe is enabled but configuration is incomplete. Update Client ID, Client Version, and Client Secret in Admin settings.",
        },
        { status: 400 },
      );
    }

    const checkoutProvider = resolveCheckoutPaymentProvider({
      cashfreeConfig,
      phonePeConfig,
    });
    if (!checkoutProvider) {
      return NextResponse.json(
        {
          message:
            "Online payment is temporarily unavailable. Please contact us on WhatsApp to complete your order.",
        },
        { status: 503 },
      );
    }
    const preferCashfree = checkoutProvider === "cashfree";
    const preferPhonePe = checkoutProvider === "phonepe";

    const productsQuantity = await buildCheckoutLineItems(
      checkout.orderProducts as OrderProducts,
    );
    if (stockControlSetting?.isEnabled) {
      const unavailable = productsQuantity.filter(
        (line) => line.quantity > Math.max(0, Number(line.stock ?? 0)),
      );
      if (unavailable.length > 0) {
        return NextResponse.json(
          {
            message: `${unavailable[0].name} has only ${Math.max(0, Number(unavailable[0].stock ?? 0))} in stock. Please reduce quantity and retry.`,
          },
          { status: 400 },
        );
      }
    }
    const sizeConfigs = await getProductSizeConfigsByProductIds(
      Object.keys(checkout.orderProducts),
    );
    for (const line of productsQuantity) {
      const cartItem = checkout.orderProducts[line.id];
      const sizeConfig = sizeConfigs.get(line.id);
      const visibleGroups = getVisibleOptionGroups(sizeConfig);
      const activeGroups = getActiveOptionGroups(sizeConfig);
      if (visibleGroups.length > 0 && activeGroups.length === 0) {
        return NextResponse.json(
          {
            message: `${line.name} is currently out of stock.`,
          },
          { status: 400 },
        );
      }
      if (visibleGroups.length === 0 && isProductOutOfStock(line.stock)) {
        return NextResponse.json(
          {
            message: `${line.name} is currently out of stock.`,
          },
          { status: 400 },
        );
      }
      if (activeGroups.length === 0) continue;

      const selections = resolveOptionSelections({
        sizeConfig,
        selections: cartItem?.selections,
        selectedSize: cartItem?.size,
      });

      for (const group of activeGroups) {
        const selected = String(selections[group.id] ?? "")
          .trim()
          .toUpperCase();
        const visibleChoice = getVisibleGroupOptions(group).find((option) => {
          const value = String(option.value ?? option.size ?? "")
            .trim()
            .toUpperCase();
          return selected ? value === selected : !value;
        });
        if (visibleChoice && !isOptionInStock(visibleChoice)) {
          const label = String(
            visibleChoice.value ?? visibleChoice.size ?? "",
          ).trim();
          return NextResponse.json(
            {
              message: `${line.name}${label ? ` (${group.name}: ${label})` : ""} is out of stock.`,
            },
            { status: 400 },
          );
        }
        const choice = findChoiceInGroup(group, selected || undefined);
        if (!choice) {
          return NextResponse.json(
            {
              message: `${line.name}: please select a ${getProductOptionDisplayName(group).toLowerCase()}.`,
            },
            { status: 400 },
          );
        }
        if (line.quantity > Number(choice.qty ?? 0)) {
          const label = String(choice.value ?? choice.size ?? "").trim();
          return NextResponse.json(
            {
              message: `${line.name}${label ? ` (${group.name}: ${label})` : ""} has only ${choice.qty} left.`,
            },
            { status: 400 },
          );
        }
      }
    }

    const subtotalAmount = calcCheckoutSubtotal(productsQuantity);
    const normalizedPromoCode = String(checkout.promoCode ?? "")
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "");
    const matchedOffer = normalizedPromoCode
      ? selectActiveOfferCodes(offerCodesConfig).find(
          (item) => item.code === normalizedPromoCode,
        ) ?? null
      : null;
    if (normalizedPromoCode && !matchedOffer) {
      return NextResponse.json(
        { message: "Invalid or inactive promo code." },
        { status: 400 },
      );
    }

    // Server-authoritative discount: the automatic welcome-banner tier and a
    // promo code never stack; the larger one wins (equal keeps the promo code).
    const offerDiscount = resolveOfferDiscount({
      subtotal: subtotalAmount,
      promoPercentage: matchedOffer?.percentage ?? 0,
      welcomeBannerEnabled: Boolean(
        offerCodesConfig.welcomeBannerOffer?.enabled,
      ),
    });
    const {
      discountSource,
      discountPercentage,
      discountAmount,
      discountedSubtotal,
      courierOrderAmount,
      bannerTier: welcomeBannerTier,
    } = offerDiscount;
    const winningPromoCode =
      discountSource === "promo" ? matchedOffer?.code ?? null : null;
    const totalQuantity = productsQuantity.reduce(
      (sum, item) => sum + item.quantity,
      0,
    );
    const totalWeightKg = totalWeightForShipping(productsQuantity);
    const courierBreakdown = calculateCourierCharge({
      state: checkout.shipping.state,
      quantity: totalQuantity,
      weightKg: totalWeightKg,
      // A winning banner discount keeps the pre-discount cart value for
      // free-shipping eligibility; promo-code behaviour is unchanged.
      orderAmount: courierOrderAmount,
      config: courierConfig,
    });
    const courierCharge = courierConfig.enabled ? courierBreakdown.charge : 0;
    const money = buildCheckoutMoneyTotals({
      exclusiveMerchandise: discountedSubtotal,
      courierCharge,
      config: courierConfig,
    });
    const gstAmount = money.gstAmount;
    const amount = money.total;
    const paymentEnvironment = resolveCheckoutPaymentEnvironment({
      preferCashfree,
      preferPhonePe,
      cashfreeConfig,
      phonePeConfig,
    });
    const reserveStock =
      Boolean(stockControlSetting?.isEnabled) &&
      shouldReserveStockAtCheckout(paymentEnvironment);
    const linePricing = buildCheckoutLinePricingRecord(productsQuantity);

    const selectedSizes = Object.fromEntries(
      Object.entries(checkout.orderProducts).map(([id, value]) => [
        id,
        String(value.size ?? "")
          .trim()
          .toUpperCase(),
      ]),
    );
    const selectedSelections = Object.fromEntries(
      Object.entries(checkout.orderProducts).map(([id, value]) => [
        id,
        resolveOptionSelections({
          sizeConfig: sizeConfigs.get(id),
          selections: value.selections,
          selectedSize: value.size,
        }),
      ]),
    );
    const productNames = new Map(
      productsQuantity.map((product) => [product.id, product.name]),
    );

    const basePaymentMeta = {
      subtotalAmount,
      discountAmount,
      discountPercentage,
      discountSource,
      promoCode: winningPromoCode,
      ...(discountSource === "welcome_banner"
        ? { welcomeBannerTier: welcomeBannerTier?.threshold ?? null }
        : {}),
      discountedSubtotal,
      courierCharge,
      gstAmount,
      gstEnabled: courierConfig.gstEnabled,
      gstPercentage: courierConfig.gstPercentage,
      courierState: checkout.shipping.state,
      courierRule: courierBreakdown.ruleApplied,
      ...(courierBreakdown.weightKg !== undefined
        ? { courierWeightKg: courierBreakdown.weightKg }
        : {}),
      totalQuantity,
      paymentEnvironment,
      linePricing,
      sizes: selectedSizes,
      selections: selectedSelections,
    };

    // Do not wrap checkout in drizzle.transaction() — postgres.js begin()
    // crashes on the shared pooler (`reading 'queue'`). Order rows are inserted
    // sequentially; stock uses atomic updates plus compensate-on-failure.
    const insertedOrder = await withRetry(
      async () => {
        const created = await db
          .insert(orders)
          .values({
            user_id: resolveOrderUserId(user?.id),
            name: checkout.shipping.fullName,
            email: checkout.shipping.email,
            addressId: checkout.shipping.addressId,
            currency: "inr",
            amount: `${amount}`,
            order_status: "pending",
            payment_status: "unpaid",
            payment_method: checkoutProvider,
            payment_provider: checkoutProvider,
            customer_mobile: checkout.shipping.mobile,
            payment_meta: basePaymentMeta,
          })
          .returning();

        let stockHeld = false;
        try {
          const featuredImageIds = [
            ...new Set(productsQuantity.map((line) => line.featuredImageId)),
          ];
          const mediaRows =
            featuredImageIds.length > 0
              ? await db
                  .select({ id: medias.id, key: medias.key })
                  .from(medias)
                  .where(inArray(medias.id, featuredImageIds))
              : [];
          const mediaKeyById = new Map(
            mediaRows.map((row) => [row.id, row.key]),
          );

          await db.insert(orderLines).values(
            productsQuantity.map(
              ({
                id,
                quantity,
                pricing,
                name,
                slug,
                productCode,
                featuredImageId,
              }) => ({
                productId: id,
                quantity,
                price: `${pricing.unitPrice}`,
                orderId: created[0].id,
                productNameSnapshot: name,
                productSlugSnapshot: slug,
                productCodeSnapshot: productCode ?? null,
                productImageKeySnapshot:
                  mediaKeyById.get(featuredImageId) ?? null,
              }),
            ),
          );

          if (reserveStock) {
            const reservationMeta = await reserveStockInTransaction(db, {
              lines: productsQuantity.map((product) => ({
                productId: product.id,
                quantity: product.quantity,
                size: selectedSizes[product.id] || undefined,
                selections: selectedSelections[product.id],
              })),
              selectedSizes,
              selectedSelections,
              sizeConfigs,
              productNames,
            });
            stockHeld = true;

            const [updatedOrder] = await db
              .update(orders)
              .set({
                payment_meta: mergePaymentMeta(
                  basePaymentMeta,
                  reservationMeta,
                ),
              })
              .where(eq(orders.id, created[0].id))
              .returning();

            return updatedOrder ? [updatedOrder] : created;
          }

          return created;
        } catch (persistError) {
          if (stockHeld) {
            await releaseStockReservation(
              created[0].id,
              "checkout_persist_failed",
              { allowOrphanFallback: true },
            ).catch(() => undefined);
          }
          await db
            .delete(orderLines)
            .where(eq(orderLines.orderId, created[0].id))
            .catch(() => undefined);
          await db
            .update(orders)
            .set({
              payment_meta: mergePaymentMeta(basePaymentMeta, {
                checkoutFailedAt: new Date().toISOString(),
                checkoutFailedReason: String(
                  persistError instanceof Error
                    ? persistError.message
                    : persistError,
                ).slice(0, 200),
              }),
            })
            .where(eq(orders.id, created[0].id))
            .catch(() => undefined);
          throw persistError;
        }
      },
      { label: "checkout:persist", attempts: 3 },
    );

    const order = insertedOrder[0];
    createdOrderId = order.id;
    const accessToken = createOrderAccessToken(order.id, order.createdAt);

    if (reserveStock) {
      // Held stock must show on these products' pages; never delay checkout for it.
      const heldProductIds = productsQuantity.map((line) => line.id);
      after(() =>
        invalidateProductCaches({ productIds: heldProductIds }).catch(
          (error) => {
            console.warn(
              "[checkout] product cache invalidation failed:",
              error,
            );
          },
        ),
      );
    }

    if (preferCashfree) {
      const payment = await createCashfreePayment({
        orderId: order.id,
        amountInRupees: amount,
        customerName: checkout.shipping.fullName,
        customerMobile: checkout.shipping.mobile,
        customerEmail: checkout.shipping.email,
        customerId: !checkout.guest ? user?.id : undefined,
        accessToken,
      });

      if (!payment?.paymentSessionId) {
        throw new Error("Cashfree payment session could not be created");
      }

      if (!validatePaymentSessionId(payment.paymentSessionId)) {
        throw new Error("Cashfree returned an invalid payment session");
      }

      const existingMeta =
        (order.payment_meta as Record<string, unknown> | null) ?? {};

      await db
        .update(orders)
        .set({
          payment_reference:
            payment.cashfreeCfOrderId ?? payment.cashfreeOrderId,
          payment_meta: mergePaymentMeta(existingMeta, {
            cashfreeOrderId: payment.cashfreeOrderId,
            cashfreeCfOrderId: payment.cashfreeCfOrderId,
          }),
        })
        .where(eq(orders.id, order.id));

      await extendStockReservationExpiry(order.id);

      return NextResponse.json({
        provider: "cashfree",
        orderId: order.id,
        accessToken,
        paymentSessionId: payment.paymentSessionId,
        environment: payment.environment,
        returnUrl: payment.returnUrl,
        checkoutOrigin: payment.checkoutOrigin,
        hostedCheckoutUrl: payment.hostedCheckoutUrl,
      });
    }

    const payment = await createPhonePePayment({
      orderId: order.id,
      amountInRupees: amount,
      customerMobile: checkout.shipping.mobile,
      customerEmail: checkout.shipping.email,
      accessToken,
    });

    if (!payment?.redirectUrl || !payment.merchantTransactionId) {
      throw new Error("PhonePe payment URL could not be created");
    }

    await db
      .update(orders)
      .set({
        phonepe_merchant_transaction_id: payment.merchantTransactionId,
        payment_reference: payment.merchantTransactionId,
      })
      .where(eq(orders.id, order.id));

    await extendStockReservationExpiry(order.id);

    return NextResponse.json({
      provider: "phonepe",
      orderId: order.id,
      accessToken,
      redirectUrl: payment.redirectUrl,
    });
  } catch (err) {
    if (createdOrderId) {
      await releaseStockReservation(createdOrderId, "checkout_failed", {
        allowOrphanFallback: true,
      }).catch((releaseErr) => {
        console.error("[checkout] stock release failed:", releaseErr);
      });

      const failReason = String(err instanceof Error ? err.message : err).slice(
        0,
        200,
      );
      await db
        .update(orders)
        .set({
          payment_meta: mergePaymentMeta({} as Record<string, unknown>, {
            checkoutFailedAt: new Date().toISOString(),
            checkoutFailedReason: failReason,
          }),
        })
        .where(eq(orders.id, createdOrderId))
        .catch(() => undefined);
    }

    if (err instanceof StockReservationError) {
      return NextResponse.json({ message: err.message }, { status: 409 });
    }

    const raw = err instanceof Error ? err.message.trim() : "";
    console.error("[checkout] create-checkout-session failed:", raw || err);

    const message =
      raw.startsWith("Cashfree") || raw.includes("mobile number")
        ? raw
        : publicErrorMessage(err, "Checkout initiation failed. Please retry.");

    return NextResponse.json({ message }, { status: 500 });
  }
}
