"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useOfferCodesConfig } from "@/providers/OfferCodesProvider";
import { WELCOME_BANNER_TIERS } from "@/lib/offers/welcome-banner-offer";
import {
  getWelcomeBannerOffer,
  isWelcomeBannerOfferDismissed,
  markWelcomeBannerOfferDismissed,
} from "@/features/offers/lib/welcomeOffer";

/** Let the page paint before the welcome banner interrupts the visitor. */
const OPEN_DELAY_MS = 1400;

const BANNER_DESKTOP_SRC = "/offers/welcome-banner-offer.webp";
const BANNER_MOBILE_SRC = "/offers/welcome-banner-offer-mobile.webp";
const BANNER_ALT = `New Year & Pongal Offer. ${WELCOME_BANNER_TIERS.map(
  (tier) =>
    `₹${tier.threshold.toLocaleString("en-IN")} and above ${tier.percentage}% OFF`,
).join(", ")}.`;
const BANNER_DESCRIPTION = `Welcome Banner Offer. ${BANNER_ALT} No code needed. The discount is applied automatically at checkout and the highest qualifying tier is used once.`;

/**
 * Automatic welcome banner: shows the fixed spend tiers as a crisp image and
 * needs no code. The actual discount is resolved in cart/checkout, never here.
 */
export function WelcomeBannerOfferDialog() {
  const offerCodesConfig = useOfferCodesConfig();
  const banner = getWelcomeBannerOffer(offerCodesConfig);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!banner || isWelcomeBannerOfferDismissed()) return;
    const timer = window.setTimeout(() => setOpen(true), OPEN_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [banner]);

  const closeBanner = useCallback(() => {
    markWelcomeBannerOfferDismissed();
    setOpen(false);
  }, []);

  if (!banner) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setOpen(true);
        else closeBanner();
      }}
    >
      <DialogContent
        hideCloseButton
        className="max-h-[calc(100dvh-1.25rem)] w-[min(100vw-1rem,60rem)] max-w-none overflow-y-auto overscroll-contain rounded-[1.25rem] border-[#d8b46c]/70 bg-[#fbf2e2] p-0 shadow-[0_28px_80px_-28px_rgba(92,26,23,0.65)] sm:rounded-[1.5rem]"
      >
        <DialogTitle className="sr-only">
          New Year &amp; Pongal Offer
        </DialogTitle>
        <DialogDescription className="sr-only">
          {BANNER_DESCRIPTION}
        </DialogDescription>

        <DialogClose asChild>
          <button
            type="button"
            aria-label="Close welcome offer"
            className="absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-[#8c1d2f]/15 bg-[#fff8ea]/95 text-[#5b1a21] shadow-md transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#143a2a]/50 touch-manipulation"
          >
            <X className="h-4 w-4" strokeWidth={2.5} />
          </button>
        </DialogClose>

        <Link
          href="/shop"
          onClick={closeBanner}
          aria-label="Shop the New Year and Pongal Offer"
          className="block w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#143a2a]/50"
        >
          <picture>
            <source media="(max-width: 639px)" srcSet={BANNER_MOBILE_SRC} />
            <img
              src={BANNER_DESKTOP_SRC}
              alt={BANNER_ALT}
              width={1600}
              height={800}
              decoding="async"
              className="block h-auto w-full"
            />
          </picture>
        </Link>

        <div className="border-t border-[#d8b46c]/35 bg-[#fbf2e2] px-3 pb-3 pt-3 sm:px-5 sm:pb-4">
          <Link
            href="/shop"
            onClick={closeBanner}
            className="flex w-full items-center justify-center rounded-xl bg-[#143a2a] px-5 py-3 text-sm font-bold uppercase tracking-[0.14em] text-[#fff8e8] shadow-md transition-colors hover:bg-[#0f2d20] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#143a2a]/40 focus-visible:ring-offset-2 focus-visible:ring-offset-[#fbf2e2] touch-manipulation"
          >
            Shop now
          </Link>
          <p className="mt-2 text-center text-[10px] leading-relaxed text-[#4a3328]/70 sm:text-[11px]">
            No code needed · Discount applied automatically at checkout · Free
            shipping eligibility is based on the cart value before this
            discount.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
