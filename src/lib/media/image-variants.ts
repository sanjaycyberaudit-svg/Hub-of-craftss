/**
 * Pre-generated WebP copies of uploaded images.
 *
 * Shared by the Next app and the `hub-of-craftss-media` Worker, so keep this
 * file free of imports and env access.
 *
 * Copies live next to the originals in R2 under `variants/`. Originals are
 * never changed, and a missing copy always falls back to the original.
 */
export const IMAGE_VARIANT_WIDTHS = [400, 800, 1600] as const;
export type ImageVariantWidth = (typeof IMAGE_VARIANT_WIDTHS)[number];

export const IMAGE_VARIANT_QUALITY: Record<ImageVariantWidth, number> = {
  400: 75,
  800: 78,
  1600: 80,
};

const UPLOADS_PREFIX = "uploads/";
const STAGING_PREFIX = "uploads/staging/";
/** Bump when sizes or quality change so old copies are not reused. */
const VARIANT_PREFIX = "variants/v1/";

/** Smallest stored width that covers the requested width. */
export function snapVariantWidth(width: number): ImageVariantWidth {
  return IMAGE_VARIANT_WIDTHS.find((w) => w >= width) ?? 1600;
}

/** Only final raster uploads get copies (SVG is vector, GIF may animate). */
export function canHaveVariants(key: string): boolean {
  if (!key.startsWith(UPLOADS_PREFIX) || key.startsWith(STAGING_PREFIX)) {
    return false;
  }
  if (key.includes("..")) return false;
  return !/\.(?:svg|gif)$/i.test(key);
}

export function variantObjectKey(
  key: string,
  width: ImageVariantWidth,
): string {
  return `${VARIANT_PREFIX}w${width}/${key}.webp`;
}

export function variantObjectKeys(key: string): string[] {
  if (!canHaveVariants(key)) return [];
  return IMAGE_VARIANT_WIDTHS.map((width) => variantObjectKey(key, width));
}
