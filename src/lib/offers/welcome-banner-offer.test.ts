import type { OfferCodesConfig } from "@/lib/integrations/settings";
import {
  getNextWelcomeBannerTier,
  getWelcomeBannerTier,
  resolveOfferDiscount,
  selectWelcomeBannerOffer,
  WELCOME_BANNER_TIERS,
} from "./welcome-banner-offer";

const config = (bannerEnabled: boolean): OfferCodesConfig => ({
  enabled: true,
  welcomeOffer: { code: "", percentage: 10, enabled: false },
  welcomeGift: { enabled: false, messages: [] },
  welcomeBannerOffer: { enabled: bannerEnabled },
  codes: [],
});

describe("welcome banner tiers", () => {
  it("keeps the fixed tiers from the banner", () => {
    expect(WELCOME_BANNER_TIERS).toEqual([
      { threshold: 999, percentage: 5 },
      { threshold: 1999, percentage: 10 },
      { threshold: 2999, percentage: 15 },
      { threshold: 3999, percentage: 20 },
      { threshold: 4999, percentage: 25 },
    ]);
  });

  it.each([
    [0, null],
    [998, null],
    [998.99, null],
    [999, 5],
    [1998, 5],
    [1998.99, 5],
    [1999, 10],
    [2998, 10],
    [2999, 15],
    [3998, 15],
    [3999, 20],
    [4998, 20],
    [4999, 25],
    [10000, 25],
  ])("maps subtotal %s to %s%% off", (subtotal, expectedPercentage) => {
    expect(getWelcomeBannerTier(subtotal)?.percentage ?? null).toBe(
      expectedPercentage,
    );
  });

  it("never goes backwards for invalid or negative subtotals", () => {
    expect(getWelcomeBannerTier(-500)).toBeNull();
    expect(getWelcomeBannerTier(Number.NaN)).toBeNull();
  });

  it("returns the next tier needed for progress hints", () => {
    expect(getNextWelcomeBannerTier(998)).toEqual({
      threshold: 999,
      percentage: 5,
    });
    expect(getNextWelcomeBannerTier(999)).toEqual({
      threshold: 1999,
      percentage: 10,
    });
    expect(getNextWelcomeBannerTier(4999)).toBeNull();
  });

  it("only selects the banner when switched on", () => {
    expect(selectWelcomeBannerOffer(config(false))).toBeNull();
    expect(selectWelcomeBannerOffer(config(true))).toEqual({ enabled: true });
  });
});

describe("resolveOfferDiscount", () => {
  it("applies nothing below the first tier", () => {
    const result = resolveOfferDiscount({
      subtotal: 998,
      welcomeBannerEnabled: true,
    });

    expect(result.discountSource).toBeNull();
    expect(result.discountAmount).toBe(0);
    expect(result.discountedSubtotal).toBe(998);
    expect(result.courierOrderAmount).toBe(998);
  });

  it("applies the 5% tier automatically at ₹999", () => {
    const result = resolveOfferDiscount({
      subtotal: 999,
      welcomeBannerEnabled: true,
    });

    expect(result.discountSource).toBe("welcome_banner");
    expect(result.discountPercentage).toBe(5);
    expect(result.discountAmount).toBe(49.95);
    expect(result.discountedSubtotal).toBe(949.05);
    expect(result.bannerTier).toEqual({ threshold: 999, percentage: 5 });
  });

  it("uses the highest qualifying tier only, never the sum of tiers", () => {
    const result = resolveOfferDiscount({
      subtotal: 2500,
      welcomeBannerEnabled: true,
    });

    expect(result.discountPercentage).toBe(10);
    expect(result.discountAmount).toBe(250);
    expect(result.discountedSubtotal).toBe(2250);
  });

  it("keeps pre-discount cart value for free-shipping eligibility", () => {
    // ₹1,050 cart drops to ₹997.50 after 5% off, but must still count as
    // ₹1,050 for free shipping because the banner does not remove it.
    const result = resolveOfferDiscount({
      subtotal: 1050,
      welcomeBannerEnabled: true,
    });

    expect(result.discountSource).toBe("welcome_banner");
    expect(result.discountedSubtotal).toBe(997.5);
    expect(result.courierOrderAmount).toBe(1050);
  });

  it("rounds money to two decimal places", () => {
    const result = resolveOfferDiscount({
      subtotal: 1999,
      welcomeBannerEnabled: true,
    });

    expect(result.discountAmount).toBe(199.9);
    expect(result.discountedSubtotal).toBe(1799.1);
  });

  it("does nothing when the banner is switched off", () => {
    const result = resolveOfferDiscount({
      subtotal: 4999,
      welcomeBannerEnabled: false,
    });

    expect(result.discountSource).toBeNull();
    expect(result.discountAmount).toBe(0);
    expect(result.discountedSubtotal).toBe(4999);
    expect(result.courierOrderAmount).toBe(4999);
  });

  it("applies the promo code alone when the banner is off", () => {
    const result = resolveOfferDiscount({
      subtotal: 2500,
      promoPercentage: 20,
      welcomeBannerEnabled: false,
    });

    expect(result.discountSource).toBe("promo");
    expect(result.discountPercentage).toBe(20);
    expect(result.discountAmount).toBe(500);
    expect(result.discountedSubtotal).toBe(2000);
    expect(result.courierOrderAmount).toBe(2000);
  });

  it("uses the banner when its tier is bigger than the promo code", () => {
    const result = resolveOfferDiscount({
      subtotal: 3000,
      promoPercentage: 10,
      welcomeBannerEnabled: true,
    });

    expect(result.discountSource).toBe("welcome_banner");
    expect(result.discountPercentage).toBe(15);
    expect(result.discountAmount).toBe(450);
    expect(result.discountedSubtotal).toBe(2550);
    expect(result.courierOrderAmount).toBe(3000);
  });

  it("uses the promo code when it is bigger than the banner tier", () => {
    const result = resolveOfferDiscount({
      subtotal: 2500,
      promoPercentage: 20,
      welcomeBannerEnabled: true,
    });

    expect(result.discountSource).toBe("promo");
    expect(result.discountPercentage).toBe(20);
    expect(result.discountAmount).toBe(500);
    expect(result.discountedSubtotal).toBe(2000);
    // Promo-code behaviour is unchanged: courier checks the discounted amount.
    expect(result.courierOrderAmount).toBe(2000);
  });

  it("keeps the entered promo code when both discounts are equal", () => {
    const result = resolveOfferDiscount({
      subtotal: 2500,
      promoPercentage: 10,
      welcomeBannerEnabled: true,
    });

    expect(result.discountSource).toBe("promo");
    expect(result.discountPercentage).toBe(10);
    expect(result.discountAmount).toBe(250);
    expect(result.courierOrderAmount).toBe(2250);
  });

  it("never stacks the two discounts", () => {
    const result = resolveOfferDiscount({
      subtotal: 5000,
      promoPercentage: 20,
      welcomeBannerEnabled: true,
    });

    // 25% banner vs 20% promo -> only 25% (1250), not 45% (2250).
    expect(result.discountSource).toBe("welcome_banner");
    expect(result.discountAmount).toBe(1250);
    expect(result.discountedSubtotal).toBe(3750);
  });

  it("ignores invalid promo percentages", () => {
    const result = resolveOfferDiscount({
      subtotal: 1500,
      promoPercentage: Number.NaN,
      welcomeBannerEnabled: true,
    });

    expect(result.discountSource).toBe("welcome_banner");
    expect(result.discountAmount).toBe(75);
  });
});
