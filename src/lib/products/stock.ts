/** Product-level stock 0 is out of stock even when stock-control warnings are off. */
export function isProductOutOfStock(stock: number | null | undefined): boolean {
  return typeof stock === "number" && Number.isFinite(stock) && stock <= 0;
}
