"use client";

export {
  selectWelcomeGift as getWelcomeGift,
  selectWelcomeOfferCode as getWelcomeOfferCode,
} from "@/lib/offers/welcome-code";
export { selectWelcomeBannerOffer as getWelcomeBannerOffer } from "@/lib/offers/welcome-banner-offer";

/** Session-only: hide for this browser tab session; show again next visit. */
const DISMISSED_KEY = "hoc:welcome-offer-dismissed";
/** Legacy permanent dismiss — cleared so old installs follow session rules. */
const LEGACY_DISMISSED_KEY = "hoc:welcome-offer-dismissed";
const CLAIMED_KEY = "hoc:welcome-offer-claimed";
const GIFT_DISMISSED_KEY = "hoc:welcome-gift-dismissed";
const BANNER_DISMISSED_KEY = "hoc:welcome-banner-offer-dismissed";
export const WELCOME_OFFER_CLOSED_EVENT = "hoc:welcome-offer-closed";

function readLocal(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage failures (private mode / blocked cookies).
  }
}

function removeLocal(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage failures (private mode / blocked cookies).
  }
}

function readSession(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string) {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Ignore storage failures (private mode / blocked cookies).
  }
}

export function isWelcomeOfferDismissed(code: string): boolean {
  // Drop permanent dismiss from older builds (industry: once per session).
  removeLocal(LEGACY_DISMISSED_KEY);
  return readSession(DISMISSED_KEY) === code;
}

export function markWelcomeOfferDismissed(code: string) {
  removeLocal(LEGACY_DISMISSED_KEY);
  writeSession(DISMISSED_KEY, code);
}

export function loadClaimedOfferCode(): string | null {
  const value = readLocal(CLAIMED_KEY);
  return value ? value.trim().toUpperCase() : null;
}

export function saveClaimedOfferCode(code: string) {
  writeLocal(CLAIMED_KEY, code.trim().toUpperCase());
}

export function clearClaimedOfferCode() {
  removeLocal(CLAIMED_KEY);
}

export function isWelcomeGiftDismissed(): boolean {
  return readLocal(GIFT_DISMISSED_KEY) === "1";
}

export function markWelcomeGiftDismissed() {
  writeLocal(GIFT_DISMISSED_KEY, "1");
}

export function notifyWelcomeOfferClosed() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(WELCOME_OFFER_CLOSED_EVENT));
}

/** Session-only: the automatic banner interrupts at most once per browser session. */
export function isWelcomeBannerOfferDismissed(): boolean {
  return readSession(BANNER_DISMISSED_KEY) === "1";
}

export function markWelcomeBannerOfferDismissed() {
  writeSession(BANNER_DISMISSED_KEY, "1");
}
