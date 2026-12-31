import type {
  OfferCodesConfig,
  WelcomeBannerConfig,
} from "@/lib/integrations/settings";

export type WelcomeBannerTier = {
  threshold: number;
  percentage: number;
};

/**
 * Fixed automatic spend tiers for the Welcome Banner Offer.
 * Highest qualifying tier applies once — tiers are never added together.
 */
export const WELCOME_BANNER_TIERS: readonly WelcomeBannerTier[] = [
  { threshold: 999, percentage: 5 },
  { threshold: 1999, percentage: 10 },
  { threshold: 2999, percentage: 15 },
  { threshold: 3999, percentage: 20 },
  { threshold: 4999, percentage: 25 },
] as const;

export type OfferDiscountSource = "welcome_banner" | "promo";

export type ResolvedOfferDiscount = {
  subtotal: number;
  discountSource: OfferDiscountSource | null;
  discountPercentage: number;
  discountAmount: number;
  discountedSubtotal: number;
  /**
   * Cart value passed to courier/free-shipping rules.
   * A winning welcome-banner discount keeps the pre-discount cart value so a
   * tier discount can never take away free shipping the shopper already earned.
   */
  courierOrderAmount: number;
  bannerTier: WelcomeBannerTier | null;
  nextBannerTier: WelcomeBannerTier | null;
};

/** Returns the automatic welcome banner only when the shop has switched it on. */
export function selectWelcomeBannerOffer(
  config: OfferCodesConfig,
): WelcomeBannerConfig | null {
  const banner = config.welcomeBannerOffer;
  return banner?.enabled ? banner : null;
}

function normalizeSubtotal(value: number): number {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  return Math.round(amount * 100) / 100;
}

/** Highest tier whose threshold is met by the merchandise subtotal. */
export function getWelcomeBannerTier(
  subtotal: number,
): WelcomeBannerTier | null {
  const amount = normalizeSubtotal(subtotal);
  let tier: WelcomeBannerTier | null = null;
  for (const candidate of WELCOME_BANNER_TIERS) {
    if (amount >= candidate.threshold) tier = candidate;
  }
  return tier;
}

/** Next tier above the current subtotal, or null at the top tier. */
export function getNextWelcomeBannerTier(
  subtotal: number,
): WelcomeBannerTier | null {
  const amount = normalizeSubtotal(subtotal);
  return (
    WELCOME_BANNER_TIERS.find((candidate) => amount < candidate.threshold) ??
    null
  );
}

function calculatePercentageDiscount(subtotal: number, percentage: number) {
  if (!Number.isFinite(percentage) || percentage <= 0) return 0;
  return Math.round(subtotal * percentage * 100) / 10000;
}

/**
 * Single source of truth for cart and checkout discount selection.
 * The automatic welcome-banner tier and a promo code never stack: the larger
 * discount wins, and an equal discount keeps the promo code the shopper entered.
 */
export function resolveOfferDiscount(params: {
  subtotal: number;
  promoPercentage?: number | null;
  welcomeBannerEnabled: boolean;
}): ResolvedOfferDiscount {
  const subtotal = normalizeSubtotal(params.subtotal);
  const promoPercentageRaw = Number(params.promoPercentage ?? 0);
  const promoPercentage =
    Number.isFinite(promoPercentageRaw) && promoPercentageRaw > 0
      ? promoPercentageRaw
      : 0;

  const bannerTier = params.welcomeBannerEnabled
    ? getWelcomeBannerTier(subtotal)
    : null;
  const bannerPercentage = bannerTier?.percentage ?? 0;

  const promoAmount = calculatePercentageDiscount(subtotal, promoPercentage);
  const bannerAmount = calculatePercentageDiscount(subtotal, bannerPercentage);

  let discountSource: OfferDiscountSource | null = null;
  let discountPercentage = 0;
  let discountAmount = 0;

  if (promoAmount > 0 && promoAmount >= bannerAmount) {
    discountSource = "promo";
    discountPercentage = promoPercentage;
    discountAmount = promoAmount;
  } else if (bannerAmount > 0) {
    discountSource = "welcome_banner";
    discountPercentage = bannerPercentage;
    discountAmount = bannerAmount;
  }

  const discountedSubtotal =
    Math.round(Math.max(0, subtotal - discountAmount) * 100) / 100;
  const courierOrderAmount =
    discountSource === "welcome_banner" ? subtotal : discountedSubtotal;

  return {
    subtotal,
    discountSource,
    discountPercentage,
    discountAmount,
    discountedSubtotal,
    courierOrderAmount,
    bannerTier,
    nextBannerTier: getNextWelcomeBannerTier(subtotal),
  };
}
