"use client";

import Image from "next/image";
import {
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { siteConfig } from "@/config/site";

const CHRISTMAS_BG = "/offers/welcome-christmas.jpg";

type WelcomeOfferChristmasSkinProps = {
  code: string;
  percentage: number;
  claimLabel: string;
  footnote: string;
  onClaim: () => void;
};

export function WelcomeOfferChristmasSkin({
  code,
  percentage,
  claimLabel,
  footnote,
  onClaim,
}: WelcomeOfferChristmasSkinProps) {
  return (
    <DialogContent className="w-[min(100vw-2rem,24rem)] max-w-none overflow-hidden rounded-[1.5rem] border-[#7a1f1f]/35 bg-[#1a0f0c] p-0 shadow-[0_28px_70px_-28px_rgba(80,10,10,0.75)]">
      <div className="relative isolate min-h-[28rem] overflow-hidden">
        <Image
          src={CHRISTMAS_BG}
          alt=""
          fill
          priority
          sizes="(max-width: 420px) 100vw, 384px"
          className="object-cover object-center"
          aria-hidden
        />
        <div
          className="absolute inset-0 bg-gradient-to-b from-[#1a0f0c]/50 via-[#1a0f0c]/70 to-[#1a0f0c]/94"
          aria-hidden
        />

        <div className="relative z-10 flex flex-col items-center px-5 pb-6 pt-7 text-center">
          <p className="font-[family-name:var(--font-hero-serif)] text-[0.95rem] font-medium tracking-wide text-[#f3e6c8]">
            {siteConfig.name}
          </p>

          <DialogTitle asChild>
            <div className="relative mt-4 max-w-[17rem]">
              <div className="rounded-[1.75rem] border border-[#f3e6c8]/40 bg-[#f7efe0]/95 px-5 py-3 shadow-md">
                <p className="font-[family-name:var(--font-hero-serif)] text-[1.55rem] font-semibold leading-tight text-[#b42318]">
                  Christmas Special Offer
                </p>
              </div>
              <span
                className="absolute -right-0.5 -top-2 h-5 w-5 rotate-[18deg] rounded-sm bg-[#c62828] shadow-sm"
                aria-hidden
              />
              <span
                className="absolute -right-1.5 -top-0.5 h-3 w-6 rotate-[18deg] rounded-t-full bg-white"
                aria-hidden
              />
            </div>
          </DialogTitle>

          <div className="mt-4 w-full max-w-[14rem] -rotate-1 rounded-md bg-gradient-to-r from-[#9e1b1b] via-[#c62828] to-[#9e1b1b] px-4 py-2 shadow-lg">
            <p className="text-center text-[1.65rem] font-black tracking-wide text-white drop-shadow-sm">
              {percentage}% OFF
            </p>
          </div>

          <DialogDescription className="mt-3 text-sm font-semibold text-[#e8f0e0]">
            Claim Your Offer Now!
          </DialogDescription>

          <div className="mt-4 flex flex-col items-center gap-2">
            <span className="rounded-full bg-[#efe2c6] px-3 py-1 text-[11px] font-semibold text-[#5c3d2e]">
              Use Code :
            </span>
            <div className="relative rounded-xl border-2 border-dashed border-white/80 bg-[#c62828] px-5 py-2.5 shadow-md">
              <p className="text-lg font-extrabold tracking-[0.12em] text-white">
                {code}
              </p>
              <span
                className="absolute -bottom-1.5 left-1/2 h-3 w-5 -translate-x-1/2 rounded-sm bg-[#9e1b1b]"
                aria-hidden
              />
            </div>
          </div>

          <button
            type="button"
            onClick={onClaim}
            className="mt-6 w-full max-w-[16rem] rounded-xl bg-[#1f5c3a] px-4 py-3 text-sm font-bold uppercase tracking-[0.12em] text-[#f3e6c8] shadow-md transition-colors hover:bg-[#174a2e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f3e6c8]/50 touch-manipulation"
          >
            {claimLabel}
          </button>

          <p className="mt-3 text-[10px] text-[#d9cbb0]/90">{footnote}</p>
        </div>
      </div>
    </DialogContent>
  );
}
