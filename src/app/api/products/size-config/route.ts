import { EDGE_CACHE_TAGS } from "@/lib/cache/constants";
import { publicCdnJson } from "@/lib/cache/public-cdn-cache";
import {
  DEFAULT_PRODUCT_OPTION_NAME,
  getProductSizeConfig,
  getProductSizeConfigsByProductIds,
  toPublicSizeConfigPayload,
  type ProductSizeConfig,
  type PublicSizeConfigPayload,
} from "@/lib/products/sizeConfig";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const emptyPayload: PublicSizeConfigPayload = {
  enabled: false,
  name: DEFAULT_PRODUCT_OPTION_NAME,
  options: [],
  groups: [],
};

function toApiPayload(config: ProductSizeConfig) {
  return toPublicSizeConfigPayload(config);
}

export async function GET(request: NextRequest) {
  try {
    const productId = request.nextUrl.searchParams.get("productId")?.trim();
    const productIdsParam = request.nextUrl.searchParams
      .get("productIds")
      ?.trim();

    if (productIdsParam) {
      const productIds = [
        ...new Set(
          productIdsParam
            .split(",")
            .map((id) => id.trim())
            .filter(Boolean),
        ),
      ];
      if (productIds.length === 0) {
        return NextResponse.json(
          { message: "Missing productIds" },
          { status: 400 },
        );
      }

      const configs = await getProductSizeConfigsByProductIds(productIds);
      const payload: Record<string, ReturnType<typeof toApiPayload>> = {};
      productIds.forEach((id) => {
        payload[id] = toApiPayload(
          configs.get(id) ?? {
            enabled: false,
            name: DEFAULT_PRODUCT_OPTION_NAME,
            options: [],
            groups: [],
          },
        );
      });
      return publicCdnJson(payload, {
        cacheTags: productIds.slice(0, 100).map(EDGE_CACHE_TAGS.product),
      });
    }

    if (!productId) {
      return NextResponse.json(
        { message: "Missing productId or productIds" },
        { status: 400 },
      );
    }

    const config = await getProductSizeConfig(productId);
    return publicCdnJson(toApiPayload(config), {
      cacheTags: [EDGE_CACHE_TAGS.product(productId)],
    });
  } catch (error) {
    console.error("[size-config] GET failed:", error);
    return NextResponse.json(emptyPayload, { status: 200 });
  }
}
