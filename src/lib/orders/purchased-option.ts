import { readPaymentMeta } from "@/lib/orders/payment-meta";

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function normalizeOptionLabel(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
}

function readSelectionLabels(value: unknown): string[] {
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const raw of Object.values(asRecord(value))) {
    const label = normalizeOptionLabel(raw);
    if (!label || seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
  }
  return labels;
}

/** Purchased variant/option for one product, from checkout payment_meta. */
export function readPurchasedOptionFromMeta(
  paymentMeta: unknown,
  productId: string | null | undefined,
): string | null {
  const id = String(productId ?? "").trim();
  if (!id) return null;

  const meta = readPaymentMeta(paymentMeta);
  const selectionLabels = readSelectionLabels(asRecord(meta.selections)[id]);
  if (selectionLabels.length > 0) return selectionLabels.join(" / ");

  const size = normalizeOptionLabel(asRecord(meta.sizes)[id]);
  return size || null;
}

/** Packing line: "Rounded black painting brush — 10 PIECE". */
export function formatPurchasedPackLineName(
  productName: string,
  purchasedOption: string | null | undefined,
): string {
  const name = String(productName ?? "").trim() || "Product";
  const option = normalizeOptionLabel(purchasedOption);
  if (!option) return name;
  if (name.toUpperCase().includes(option)) return name;
  return `${name} — ${option}`;
}
