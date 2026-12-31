"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { siteConfig } from "@/config/site";
import {
  Dialog,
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

function formatThreshold(threshold: number) {
  return `₹${threshold.toLocaleString("en-IN")}`;
}

/**
 * Automatic welcome banner: shows the fixed spend tiers and needs no code.
 * The actual discount is resolved in cart/checkout, never by this popup.
 */
export function WelcomeBannerOfferDialog() {
  const offerCodesConfig = useOfferCodesConfig();
  const router = useRouter();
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

  const handleShopNow = useCallback(() => {
    closeBanner();
    router.push("/shop");
  }, [closeBanner, router]);

  if (!banner) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setOpen(true);
        else closeBanner();
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-1.5rem)] w-[min(100vw-1.5rem,46rem)] max-w-none overflow-y-auto overscroll-contain rounded-[1.5rem] border-[#d8b46c]/70 bg-[#fbf2e2] p-0 shadow-[0_28px_80px_-28px_rgba(92,26,23,0.65)]">
        <div className="relative isolate overflow-hidden bg-[radial-gradient(circle_at_top_left,_rgba(220,176,96,0.32),_transparent_38%),radial-gradient(circle_at_bottom_right,_rgba(140,29,47,0.16),_transparent_42%),linear-gradient(180deg,#fff9ef_0%,#f9ecd4_100%)] px-4 pb-5 pt-5 sm:px-8 sm:pb-7 sm:pt-7">
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r from-[#8c1d2f] via-[#d4a24c] to-[#1e4735]"
            aria-hidden
          />

          <div className="mx-auto flex max-w-[39rem] flex-col items-center text-center">
            <p className="text-[10px] font-semibold uppercase tracking-[0.32em] text-[#1e4735]/75 sm:text-[11px]">
              {siteConfig.name}
            </p>

            <div
              className="mt-2 flex items-center gap-2 text-[#b8872d]"
              aria-hidden
            >
              <span className="h-px w-8 bg-gradient-to-r from-transparent to-[#c89a46] sm:w-14" />
              <span className="text-sm">✦</span>
              <span className="h-px w-8 bg-gradient-to-l from-transparent to-[#c89a46] sm:w-14" />
            </div>

            <DialogTitle asChild>
              <h2 className="mt-1 font-[family-name:var(--font-hero-serif)] text-[1.7rem] font-semibold leading-[1.08] tracking-[-0.02em] text-[#143a2a] sm:text-[2.35rem]">
                New Year &amp; Pongal
              </h2>
            </DialogTitle>

            <div className="mt-2 inline-flex -rotate-1 items-center bg-[#8c1d2f] px-7 py-1.5 text-white shadow-[0_8px_18px_-10px_rgba(92,26,23,0.9)] [clip-path:polygon(5%_0,95%_0,100%_50%,95%_100%,5%_100%,0_50%)] sm:px-10 sm:py-2">
              <span className="font-[family-name:var(--font-hero-serif)] text-xl font-semibold italic leading-none sm:text-2xl">
                Offer
              </span>
            </div>

            <DialogDescription className="mt-3 max-w-md text-xs leading-relaxed text-[#4a3328]/80 sm:text-sm">
              Shop more, save more. Your discount is applied automatically at
              checkout — the highest tier you qualify for is used once.
            </DialogDescription>

            <ul
              className="mt-4 grid w-full max-w-[32rem] gap-2"
              aria-label="Welcome banner discount tiers"
            >
              {WELCOME_BANNER_TIERS.map((tier) => (
                <li
                  key={tier.threshold}
                  className="grid grid-cols-[1fr_6.75rem] overflow-hidden rounded-full border border-[#d9b56a]/80 bg-[#f6e4c4] shadow-[0_3px_0_rgba(184,135,45,0.16)] sm:grid-cols-[1fr_9rem]"
                >
                  <span className="flex items-center justify-center px-3 py-2 text-sm font-semibold text-[#5d1b22] sm:text-base">
                    {formatThreshold(tier.threshold)} and above
                  </span>
                  <span className="flex items-center justify-center bg-[#8c1d2f] px-2 py-2 text-sm font-extrabold tracking-wide text-white sm:text-base">
                    {tier.percentage}% OFF
                  </span>
                </li>
              ))}
            </ul>

            <button
              type="button"
              onClick={handleShopNow}
              className="mt-5 w-full max-w-[22rem] rounded-xl bg-[#143a2a] px-5 py-3 text-sm font-bold uppercase tracking-[0.14em] text-[#fff8e8] shadow-md transition-colors hover:bg-[#0f2d20] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#143a2a]/40 focus-visible:ring-offset-2 focus-visible:ring-offset-[#fbf2e2] touch-manipulation"
            >
              Shop now
            </button>

            <p className="mt-2.5 text-[10px] leading-relaxed text-[#4a3328]/70 sm:text-[11px]">
              Automatic discount · Free shipping eligibility is based on the
              cart value before this discount.
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
