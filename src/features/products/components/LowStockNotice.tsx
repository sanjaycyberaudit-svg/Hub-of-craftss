"use client";

import { isProductOutOfStock } from "@/lib/products/stock";
import { useStockControlConfig } from "@/providers/StockControlProvider";

type LowStockNoticeProps = {
  stock: number | null;
  outOfStock?: boolean;
  className?: string;
};

export default function LowStockNotice({
  stock,
  outOfStock = false,
  className,
}: LowStockNoticeProps) {
  const stockControl = useStockControlConfig();
  const soldOut = outOfStock || isProductOutOfStock(stock);

  if (soldOut) {
    return (
      <p className={className ?? "text-xs font-medium text-destructive"}>
        Out of stock
      </p>
    );
  }

  if (!stockControl.enabled || typeof stock !== "number") return null;
  if (stock < 0) return null;
  if (stock >= stockControl.lowStockThreshold) return null;

  return (
    <p className={className ?? "text-xs font-medium text-destructive"}>
      {`Only ${stock} left`}
    </p>
  );
}
