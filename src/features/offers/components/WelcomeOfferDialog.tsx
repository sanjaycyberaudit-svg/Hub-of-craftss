"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/use-toast";
import { useOfferCodesConfig } from "@/providers/OfferCodesProvider";
import {
  getWelcomeOfferCode,
  isWelcomeOfferDismissed,
  markWelcomeOfferDismissed,
  notifyWelcomeOfferClosed,
  saveClaimedOfferCode,
} from "@/features/offers/lib/welcomeOffer";
import { WelcomeOfferClassicSkin } from "@/features/offers/components/WelcomeOfferClassicSkin";
import { WelcomeOfferChristmasSkin } from "@/features/offers/components/WelcomeOfferChristmasSkin";

/** Let the page paint before the offer interrupts the visitor. */
const OPEN_DELAY_MS = 1400;

/**
 * Promo popup offer. Guests and signed-in shoppers claim without sign-up;
 * code auto-applies at checkout and is reusable (not first-order only).
 */
export function WelcomeOfferDialog({
  onClosed,
}: {
  onClosed?: () => void;
} = {}) {
  const offerCodesConfig = useOfferCodesConfig();
  const router = useRouter();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [unseen, setUnseen] = useState(false);

  const offer = getWelcomeOfferCode(offerCodesConfig);
  const code = offer?.code ?? null;

  useEffect(() => {
    if (!code) return;
    // Once per browser session (sessionStorage). Claimed code still saves for
    // checkout, but does not permanently suppress the popup.
    setUnseen(!isWelcomeOfferDismissed(code));
  }, [code]);

  useEffect(() => {
    if (!unseen) return;

    const timer = window.setTimeout(() => setOpen(true), OPEN_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [unseen]);

  const closeOffer = useCallback(() => {
    if (code) markWelcomeOfferDismissed(code);
    setOpen(false);
    notifyWelcomeOfferClosed();
    onClosed?.();
  }, [code, onClosed]);

  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (next) {
        setOpen(true);
        return;
      }
      closeOffer();
    },
    [closeOffer],
  );

  const handleClaim = useCallback(() => {
    if (!code) return;
    saveClaimedOfferCode(code);
    closeOffer();
    toast({
      title: "Offer saved",
      description: `${code} will be applied at checkout.`,
    });
    router.push("/shop");
  }, [closeOffer, code, router, toast]);

  if (!offer || !code) return null;

  const claimLabel = "Claim offer";
  const footnote = "Applied automatically at checkout. Use it anytime.";
  const skinProps = {
    code,
    percentage: offer.percentage,
    claimLabel,
    footnote,
    onClaim: handleClaim,
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {offer.popupTheme === "christmas" ? (
        <WelcomeOfferChristmasSkin {...skinProps} />
      ) : (
        <WelcomeOfferClassicSkin {...skinProps} />
      )}
    </Dialog>
  );
}
