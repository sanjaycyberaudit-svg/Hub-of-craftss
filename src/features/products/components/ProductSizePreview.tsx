"use client";

import { useEffect, useMemo, useState } from "react";
import { fetchWithTimeout } from "@/lib/network/fetchWithTimeout";
import {
  DEFAULT_PRODUCT_OPTION_NAME,
  formatStorefrontOptionLabel,
  isOptionInStock,
} from "@/lib/products/sizeConfig-shared";

type SizeOption = {
  value?: string;
  size?: string;
  qty: number;
};

type SizeConfigResponse = {
  enabled: boolean;
  name?: string;
  options: SizeOption[];
  groups?: Array<{
    id?: string;
    name?: string;
    options: SizeOption[];
  }>;
};

export default function ProductSizePreview({
  productId,
}: {
  productId: string;
}) {
  const [data, setData] = useState<SizeConfigResponse | null>(null);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const res = await fetchWithTimeout(
          `/api/products/size-config?productId=${encodeURIComponent(productId)}`,
          { cache: "no-store" },
        );
        if (!res.ok) return;
        const payload = (await res.json()) as SizeConfigResponse;
        if (!mounted) return;
        setData(payload);
      } catch {
        // Option preview should not break product card UI.
      }
    };
    void load();
    return () => {
      mounted = false;
    };
  }, [productId]);

  const optionName =
    String(data?.name ?? "").trim() || DEFAULT_PRODUCT_OPTION_NAME;

  const pills = useMemo(() => {
    if (!data?.enabled) return [];
    const groups =
      Array.isArray(data.groups) && data.groups.length > 0
        ? data.groups
        : [{ name: data.name, options: data.options ?? [] }];
    return groups.flatMap((group) =>
      (group.options ?? []).map((option) => {
        const label = formatStorefrontOptionLabel(option);
        const text =
          groups.length > 1
            ? `${String(group.name ?? optionName).trim() || optionName}: ${label}`
            : label;
        return {
          key: text,
          text,
          outOfStock: !isOptionInStock(option),
        };
      }),
    );
  }, [data, optionName]);

  if (pills.length === 0) return null;

  const allOutOfStock = pills.every((pill) => pill.outOfStock);

  return (
    <div className="space-y-1">
      {allOutOfStock ? (
        <p className="text-xs font-medium text-destructive">Out of stock</p>
      ) : null}
      <div
        className="craft-size-pills"
        aria-label={`${optionName}: ${pills.map((pill) => pill.text).join(", ")}`}
      >
        {pills.map((pill) => (
          <span
            key={pill.key}
            className={
              pill.outOfStock
                ? "craft-size-pill craft-size-pill--oos"
                : "craft-size-pill"
            }
          >
            {pill.text}
          </span>
        ))}
      </div>
    </div>
  );
}
