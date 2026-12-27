/**
 * @jest-environment node
 */
import {
  CDN_PRESETS,
  cdnImageUrl,
  cdnPresetForWidth,
  extractMediaObjectKey,
  getImageDeliveryMode,
} from "./cdn-image";

describe("cdn-image", () => {
  const prevMode = process.env.NEXT_PUBLIC_IMAGE_DELIVERY_MODE;
  const prevCdn = process.env.NEXT_PUBLIC_CDN_URL;
  const prevOrigin = process.env.NEXT_PUBLIC_MEDIA_CDN_ORIGIN;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_IMAGE_DELIVERY_MODE = "cloudflare";
    process.env.NEXT_PUBLIC_CDN_URL =
      "https://pub-d036df4365494925a278f4ecf244316d.r2.dev";
    process.env.NEXT_PUBLIC_MEDIA_CDN_ORIGIN =
      "https://media.hubsofcraftss.com";
  });

  afterAll(() => {
    process.env.NEXT_PUBLIC_IMAGE_DELIVERY_MODE = prevMode;
    process.env.NEXT_PUBLIC_CDN_URL = prevCdn;
    process.env.NEXT_PUBLIC_MEDIA_CDN_ORIGIN = prevOrigin;
  });

  it("defaults to cloudflare mode once CF CDN is validated", () => {
    delete process.env.NEXT_PUBLIC_IMAGE_DELIVERY_MODE;
    expect(getImageDeliveryMode()).toBe("cloudflare");
  });

  it("extracts keys from r2.dev URLs and raw keys", () => {
    process.env.NEXT_PUBLIC_IMAGE_DELIVERY_MODE = "cloudflare";
    expect(extractMediaObjectKey("uploads/foo.webp")).toBe("uploads/foo.webp");
    expect(
      extractMediaObjectKey(
        "https://pub-d036df4365494925a278f4ecf244316d.r2.dev/uploads/foo.webp",
      ),
    ).toBe("uploads/foo.webp");
    expect(
      extractMediaObjectKey(
        "https://media.hubsofcraftss.com/uploads/upload-abc.png",
      ),
    ).toBe("uploads/upload-abc.png");
    expect(extractMediaObjectKey("/images/local.svg")).toBeNull();
  });

  it("builds media.hubsofcraftss.com /cdn resize URLs", () => {
    process.env.NEXT_PUBLIC_IMAGE_DELIVERY_MODE = "cloudflare";
    const url = cdnImageUrl("uploads/upload-abc.png", CDN_PRESETS.card);
    expect(url).toBe(
      "https://media.hubsofcraftss.com/cdn/w=400,q=75,f=webp/uploads/upload-abc.png",
    );
  });

  it("snaps absolute r2 URLs up to a stored width", () => {
    process.env.NEXT_PUBLIC_IMAGE_DELIVERY_MODE = "cloudflare";
    const url = cdnImageUrl(
      "https://pub-d036df4365494925a278f4ecf244316d.r2.dev/uploads/upload-abc.png",
      { width: 1200, quality: 78, format: "webp" },
    );
    expect(url).toContain("/cdn/w=1600,q=78,f=webp/uploads/upload-abc.png");
  });

  it("maps optimizeWidth to the nearest stored width", () => {
    expect(cdnPresetForWidth(112).width).toBe(400);
    expect(cdnPresetForWidth(400).width).toBe(400);
    expect(cdnPresetForWidth(800).width).toBe(800);
    expect(cdnPresetForWidth(1200).width).toBe(1600);
    expect(cdnPresetForWidth(5000).width).toBe(1600);
  });

  it("builds heroMobile LCP URLs at 800px", () => {
    process.env.NEXT_PUBLIC_IMAGE_DELIVERY_MODE = "cloudflare";
    const url = cdnImageUrl("uploads/upload-hero.png", CDN_PRESETS.heroMobile);
    expect(url).toBe(
      "https://media.hubsofcraftss.com/cdn/w=800,q=75,f=webp/uploads/upload-hero.png",
    );
  });
});
