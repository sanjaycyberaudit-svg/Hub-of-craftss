"use client";

import { useOfferCodesConfig } from "@/providers/OfferCodesProvider";
import { getWelcomeBannerOffer } from "@/features/offers/lib/welcomeOffer";
import { WelcomeBannerOfferDialog } from "./WelcomeBannerOfferDialog";
import { WelcomeGiftDialog } from "./WelcomeGiftDialog";
import { WelcomeOfferDialog } from "./WelcomeOfferDialog";

/**
 * Mounts the welcome popups. The automatic welcome banner is exclusive while
 * switched on; when it is off, the existing % offer and free-gift popups run
 * exactly as before.
 */
export function WelcomePopups() {
  const config = useOfferCodesConfig();
  const banner = getWelcomeBannerOffer(config);

  if (banner) return <WelcomeBannerOfferDialog />;

  return (
    <>
      <WelcomeOfferDialog />
      <WelcomeGiftDialog />
    </>
  );
}
