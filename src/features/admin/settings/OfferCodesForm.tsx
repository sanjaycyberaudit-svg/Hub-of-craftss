"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/components/ui/use-toast";
import {
  AdminLoadingState,
  LoadingButtonLabel,
} from "@/components/admin/AdminLoadingState";
import { fetchWithTimeout } from "@/lib/network/fetchWithTimeout";
import {
  mergeWelcomeGiftPresets,
  parseWelcomeExtraMessages,
} from "@/lib/offers/welcome-gift-presets";
import { WELCOME_BANNER_TIERS } from "@/lib/offers/welcome-banner-offer";

type ApiSettingRecord = {
  key: string;
  isEnabled: boolean;
  value: Record<string, unknown>;
} | null;

type IntegrationsPayload = {
  offerCodes: ApiSettingRecord;
};

type OfferFormItem = {
  code: string;
  percentage: number;
  enabled: boolean;
};

type WelcomeOfferPopupTheme = "classic" | "christmas";

type WelcomeOfferFormItem = OfferFormItem & {
  popupTheme: WelcomeOfferPopupTheme;
};

type WelcomeGiftForm = {
  enabled: boolean;
  messages: string[];
};

type WelcomeBannerForm = {
  enabled: boolean;
};

type FormState = {
  commonEnabled: boolean;
  welcomeOffer: WelcomeOfferFormItem;
  welcomeGift: WelcomeGiftForm;
  welcomeBannerOffer: WelcomeBannerForm;
  codes: OfferFormItem[];
};

const DEFAULT_FORM: FormState = {
  commonEnabled: true,
  welcomeOffer: {
    code: "",
    percentage: 10,
    enabled: false,
    popupTheme: "classic",
  },
  welcomeGift: {
    enabled: false,
    messages: [],
  },
  welcomeBannerOffer: {
    enabled: false,
  },
  codes: [{ code: "", percentage: 10, enabled: true }],
};

function parsePopupTheme(raw: unknown): WelcomeOfferPopupTheme {
  return raw === "christmas" ? "christmas" : "classic";
}

function normalizeCode(raw: string) {
  return raw.toUpperCase().replace(/\s+/g, "");
}

function parsePercentageInput(raw: string) {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return 0;
  return Math.min(90, Math.max(0, Math.round(parsed)));
}

export function OfferCodesForm() {
  const { toast } = useToast();
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [form, setForm] = useState<FormState>(DEFAULT_FORM);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setIsLoading(true);
      try {
        const response = await fetchWithTimeout("/api/admin/integrations", {
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Could not load offer code settings");
        const payload = (await response.json()) as IntegrationsPayload;
        if (cancelled) return;

        const value = payload.offerCodes?.value ?? {};
        const rawCodes = Array.isArray(value.codes) ? value.codes : [];
        const parsed = rawCodes
          .map((entry) => {
            const item = entry as Record<string, unknown>;
            const code = normalizeCode(String(item.code ?? ""));
            if (!code) return null;
            const percentageRaw = Number(item.percentage ?? 10);
            return {
              code,
              percentage: Number.isFinite(percentageRaw)
                ? Math.min(90, Math.max(1, Math.round(percentageRaw)))
                : 10,
              enabled: Boolean(item.enabled ?? true),
            } satisfies OfferFormItem;
          })
          .filter((item): item is OfferFormItem => Boolean(item));
        const hasDedicatedWelcome = Object.prototype.hasOwnProperty.call(
          value,
          "welcomeOffer",
        );
        const rawWelcome = (value.welcomeOffer ?? {}) as Record<
          string,
          unknown
        >;
        const legacyWelcomeIndex = hasDedicatedWelcome
          ? -1
          : parsed.findIndex((item) => item.enabled);
        const legacyWelcome =
          legacyWelcomeIndex >= 0 ? parsed[legacyWelcomeIndex] : null;
        const welcomeOffer: WelcomeOfferFormItem = hasDedicatedWelcome
          ? {
              code: normalizeCode(String(rawWelcome.code ?? "")),
              percentage: Math.min(
                90,
                Math.max(1, Math.round(Number(rawWelcome.percentage) || 10)),
              ),
              enabled: Boolean(rawWelcome.enabled),
              popupTheme: parsePopupTheme(rawWelcome.popupTheme),
            }
          : legacyWelcome
            ? {
                ...legacyWelcome,
                popupTheme: "classic" as const,
              }
            : { ...DEFAULT_FORM.welcomeOffer };

        const hasWelcomeGift = Object.prototype.hasOwnProperty.call(
          value,
          "welcomeGift",
        );
        const rawGift = (value.welcomeGift ?? {}) as Record<string, unknown>;
        const legacyGiftMessages = parseWelcomeExtraMessages(
          rawWelcome.extraMessages,
        );
        const giftMessages = hasWelcomeGift
          ? parseWelcomeExtraMessages(rawGift.messages)
          : legacyGiftMessages;
        const welcomeGift: WelcomeGiftForm = {
          enabled: hasWelcomeGift
            ? Boolean(rawGift.enabled)
            : legacyGiftMessages.length > 0,
          messages: giftMessages,
        };

        const rawBanner = (value.welcomeBannerOffer ?? {}) as Record<
          string,
          unknown
        >;
        const welcomeBannerOffer: WelcomeBannerForm = {
          enabled: Boolean(rawBanner.enabled),
        };

        const commonCodes = parsed.filter(
          (item, index) =>
            index !== legacyWelcomeIndex && item.code !== welcomeOffer.code,
        );

        setForm({
          commonEnabled: payload.offerCodes?.isEnabled ?? true,
          welcomeOffer,
          welcomeGift,
          welcomeBannerOffer,
          codes: commonCodes.length > 0 ? commonCodes : DEFAULT_FORM.codes,
        });
      } catch (error) {
        toast({
          title: "Could not load offer codes",
          description: error instanceof Error ? error.message : "Please retry.",
          variant: "destructive",
        });
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [toast]);

  const disabled = useMemo(() => isLoading || isSaving, [isLoading, isSaving]);

  const updateCode = <K extends keyof OfferFormItem>(
    index: number,
    key: K,
    value: OfferFormItem[K],
  ) => {
    setForm((prev) => ({
      ...prev,
      codes: prev.codes.map((code, i) =>
        i === index ? { ...code, [key]: value } : code,
      ),
    }));
  };

  const addCode = () => {
    setForm((prev) => ({
      ...prev,
      codes: [...prev.codes, { code: "", percentage: 10, enabled: true }],
    }));
  };

  const removeCode = (index: number) => {
    setForm((prev) => {
      if (prev.codes.length <= 1) return prev;
      return { ...prev, codes: prev.codes.filter((_, i) => i !== index) };
    });
  };

  const onSave = async () => {
    setIsSaving(true);
    try {
      const welcomeCode = normalizeCode(form.welcomeOffer.code);
      if (form.welcomeOffer.enabled && welcomeCode.length < 3) {
        throw new Error(
          "Add a popup offer code with at least 3 characters, or disable the popup.",
        );
      }
      if (
        !Number.isFinite(form.welcomeOffer.percentage) ||
        form.welcomeOffer.percentage < 1
      ) {
        throw new Error("Popup offer discount must be at least 1%.");
      }

      const giftMessages = parseWelcomeExtraMessages(form.welcomeGift.messages);
      if (form.welcomeGift.enabled && giftMessages.length === 0) {
        throw new Error(
          "Add at least one free gift message, or disable the gift popup.",
        );
      }

      const dedup = new Map<string, OfferFormItem>();
      form.codes.forEach((item) => {
        const code = normalizeCode(item.code);
        if (!code) return;
        if (!Number.isFinite(item.percentage) || item.percentage < 1) {
          throw new Error(`Discount for ${code} must be at least 1%.`);
        }
        dedup.set(code, {
          code,
          percentage: Math.min(90, Math.max(1, Math.round(item.percentage))),
          enabled: item.enabled,
        });
      });

      if (welcomeCode && dedup.has(welcomeCode)) {
        throw new Error(
          "Use different codes for the popup offer and common offers.",
        );
      }
      if (form.commonEnabled && dedup.size === 0) {
        throw new Error(
          "Add at least one common offer code, or disable common offers.",
        );
      }

      const response = await fetchWithTimeout("/api/admin/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: "offer_codes",
          isEnabled: form.commonEnabled,
          value: {
            welcomeOffer: {
              code: welcomeCode,
              percentage: Math.min(
                90,
                Math.max(1, Math.round(form.welcomeOffer.percentage)),
              ),
              enabled: form.welcomeOffer.enabled,
              popupTheme: form.welcomeOffer.popupTheme,
            },
            welcomeGift: {
              enabled: form.welcomeGift.enabled,
              messages: giftMessages,
            },
            welcomeBannerOffer: {
              enabled: form.welcomeBannerOffer.enabled,
            },
            codes: Array.from(dedup.values()),
          },
        }),
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "Save failed");
        throw new Error(text || "Save failed");
      }

      toast({
        title: "Offer settings saved",
        description:
          "Welcome offer, welcome banner, free gifts, and common codes have been updated.",
      });
    } catch (error) {
      toast({
        title: "Save failed",
        description: error instanceof Error ? error.message : "Please retry.",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Offer Codes</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <AdminLoadingState message="Loading offer codes..." />
        ) : null}

        <section className="space-y-3 rounded-lg border border-primary/20 bg-primary/[0.03] p-4">
          <div>
            <h3 className="font-semibold">Welcome popup offer</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Percentage / code popup when visitors open the store. Guests can
              claim without signing up; the code works on any order. Independent
              of the free gift popup below.
            </p>
          </div>

          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={form.welcomeOffer.enabled}
              onChange={(event) =>
                setForm((prev) => ({
                  ...prev,
                  welcomeOffer: {
                    ...prev.welcomeOffer,
                    enabled: event.target.checked,
                  },
                }))
              }
            />
            Enable welcome offer popup
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="welcome-offer-code">Popup offer code</Label>
              <Input
                id="welcome-offer-code"
                value={form.welcomeOffer.code}
                disabled={!form.welcomeOffer.enabled}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    welcomeOffer: {
                      ...prev.welcomeOffer,
                      code: normalizeCode(event.target.value),
                    },
                  }))
                }
                placeholder="WELCOME10"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="welcome-offer-pct">Discount %</Label>
              <Input
                id="welcome-offer-pct"
                type="text"
                inputMode="numeric"
                disabled={!form.welcomeOffer.enabled}
                value={
                  form.welcomeOffer.percentage === 0
                    ? ""
                    : form.welcomeOffer.percentage
                }
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    welcomeOffer: {
                      ...prev.welcomeOffer,
                      percentage: parsePercentageInput(event.target.value),
                    },
                  }))
                }
                onBlur={() =>
                  setForm((prev) => ({
                    ...prev,
                    welcomeOffer: {
                      ...prev.welcomeOffer,
                      percentage: Math.min(
                        90,
                        Math.max(1, Number(prev.welcomeOffer.percentage) || 1),
                      ),
                    },
                  }))
                }
                placeholder="10"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="welcome-offer-theme">Popup theme</Label>
            <select
              id="welcome-offer-theme"
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              value={form.welcomeOffer.popupTheme}
              disabled={!form.welcomeOffer.enabled}
              onChange={(event) =>
                setForm((prev) => ({
                  ...prev,
                  welcomeOffer: {
                    ...prev.welcomeOffer,
                    popupTheme: parsePopupTheme(event.target.value),
                  },
                }))
              }
            >
              <option value="classic">Classic</option>
              <option value="christmas">Christmas Special</option>
            </select>
            <p className="text-xs text-muted-foreground">
              Classic is the cream/rose popup. Christmas Special uses the
              festive storefront skin.
            </p>
          </div>
        </section>

        <section className="space-y-3 rounded-lg border border-primary/20 bg-primary/[0.03] p-4">
          <div>
            <h3 className="font-semibold">Welcome banner offer</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Automatic spend-tier discount shown as a welcome banner. No code
              needed. While this is on, it is the only welcome popup shown; the
              larger of its tier or a customer-entered promo code applies, never
              both. Free shipping stays based on the cart value before this
              discount.
            </p>
          </div>

          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              disabled={disabled}
              checked={form.welcomeBannerOffer.enabled}
              onChange={(event) =>
                setForm((prev) => ({
                  ...prev,
                  welcomeBannerOffer: {
                    enabled: event.target.checked,
                  },
                }))
              }
            />
            Enable welcome banner offer
          </label>

          <div className="flex flex-wrap gap-2">
            {WELCOME_BANNER_TIERS.map((tier) => (
              <span
                key={tier.threshold}
                className="rounded-full border border-brand-rose/20 bg-background/70 px-2.5 py-1 text-[11px] font-medium text-foreground/80"
              >
                ₹{tier.threshold.toLocaleString("en-IN")}+ · {tier.percentage}%
                OFF
              </span>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Fixed tiers — the highest qualifying tier applies once. Turning this
            off restores the welcome offer and free gift popups exactly as saved
            above.
          </p>
        </section>

        <section className="space-y-3 rounded-lg border border-primary/20 bg-primary/[0.03] p-4">
          <div>
            <h3 className="font-semibold">Free gift popup</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Separate popup listing free-gift thresholds (Tamil + English). Can
              be on or off independently of the % welcome offer.
            </p>
          </div>

          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={form.welcomeGift.enabled}
              onChange={(event) =>
                setForm((prev) => ({
                  ...prev,
                  welcomeGift: {
                    ...prev.welcomeGift,
                    enabled: event.target.checked,
                  },
                }))
              }
            />
            Enable free gift popup
          </label>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!form.welcomeGift.enabled}
              onClick={() => {
                const next = mergeWelcomeGiftPresets(form.welcomeGift.messages);
                const added = next.length - form.welcomeGift.messages.length;
                if (added > 0) {
                  setForm((prev) => ({
                    ...prev,
                    welcomeGift: {
                      ...prev.welcomeGift,
                      messages: next,
                    },
                  }));
                }
                toast({
                  title:
                    added > 0
                      ? `Added ${added} gift lines`
                      : "Gift lines already present",
                  description:
                    added > 0
                      ? "Tamil and English free-gift lines were added. Save to publish."
                      : "Those gift texts are already in the list.",
                });
              }}
            >
              Add free gift offers (Tamil + English)
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!form.welcomeGift.enabled}
              onClick={() =>
                setForm((prev) => ({
                  ...prev,
                  welcomeGift: {
                    ...prev.welcomeGift,
                    messages: [...prev.welcomeGift.messages, ""],
                  },
                }))
              }
            >
              Add blank line
            </Button>
          </div>

          {form.welcomeGift.messages.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No gift messages yet. Click the button above to add them.
            </p>
          ) : (
            <div className="space-y-2">
              {form.welcomeGift.messages.map((line, index) => (
                <div key={index} className="flex items-start gap-2">
                  <Input
                    value={line}
                    disabled={!form.welcomeGift.enabled}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        welcomeGift: {
                          ...prev.welcomeGift,
                          messages: prev.welcomeGift.messages.map((item, i) =>
                            i === index ? event.target.value : item,
                          ),
                        },
                      }))
                    }
                    placeholder="Gift offer line (Tamil or English)"
                  />
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={!form.welcomeGift.enabled}
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        welcomeGift: {
                          ...prev.welcomeGift,
                          messages: prev.welcomeGift.messages.filter(
                            (_, i) => i !== index,
                          ),
                        },
                      }))
                    }
                  >
                    Remove
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-3 rounded-lg border p-4">
          <div>
            <h3 className="font-semibold">Common offer codes</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Normal checkout promotions. Separate from the welcome and free
              gift popups; can be used on later orders.
            </p>
          </div>

          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={form.commonEnabled}
              onChange={(event) =>
                setForm((prev) => ({
                  ...prev,
                  commonEnabled: event.target.checked,
                }))
              }
            />
            Enable common offer codes
          </label>

          <div className="space-y-3">
            {form.codes.map((item, index) => (
              <div key={index} className="rounded-md border p-3">
                <div className="grid gap-3 md:grid-cols-[1.2fr,0.8fr,0.8fr,auto]">
                  <div className="space-y-1">
                    <Label htmlFor={`offer-code-${index}`}>Code</Label>
                    <Input
                      id={`offer-code-${index}`}
                      disabled={!form.commonEnabled}
                      value={item.code}
                      onChange={(event) =>
                        updateCode(
                          index,
                          "code",
                          normalizeCode(event.target.value),
                        )
                      }
                      placeholder="WELCOME10"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`offer-pct-${index}`}>Discount %</Label>
                    <Input
                      id={`offer-pct-${index}`}
                      type="text"
                      inputMode="numeric"
                      min={1}
                      max={90}
                      disabled={!form.commonEnabled}
                      value={item.percentage === 0 ? "" : item.percentage}
                      onChange={(event) =>
                        updateCode(
                          index,
                          "percentage",
                          parsePercentageInput(event.target.value),
                        )
                      }
                      onBlur={() =>
                        updateCode(
                          index,
                          "percentage",
                          Math.min(
                            90,
                            Math.max(1, Number(item.percentage) || 1),
                          ),
                        )
                      }
                      placeholder="5"
                    />
                  </div>
                  <label className="flex items-end gap-2 text-sm pb-2">
                    <input
                      type="checkbox"
                      disabled={!form.commonEnabled}
                      checked={item.enabled}
                      onChange={(event) =>
                        updateCode(index, "enabled", event.target.checked)
                      }
                    />
                    Active
                  </label>
                  <div className="flex items-end">
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={() => removeCode(index)}
                      disabled={!form.commonEnabled || form.codes.length <= 1}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <Button
            type="button"
            variant="outline"
            onClick={addCode}
            disabled={!form.commonEnabled}
          >
            Add common code
          </Button>
        </section>

        <div className="flex justify-end">
          <Button onClick={onSave} disabled={disabled}>
            <LoadingButtonLabel
              isLoading={isSaving}
              loadingText="Saving..."
              idleText="Save offer codes"
            />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export default OfferCodesForm;
