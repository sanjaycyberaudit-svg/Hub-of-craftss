import { adminOrderToPackingSlip } from "./admin-order-pdf-label";

describe("admin packing slip line names", () => {
  it("prints the purchased option and keeps cart quantity", () => {
    const slip = adminOrderToPackingSlip({
      id: "pzgngjbh6b51ipbx5gdpllb0",
      internalRef: "26120041",
      createdAt: "2026-12-23T16:27:29.037Z",
      amount: 400,
      pricingMeta: {},
      customerName: "Customer",
      customerMobile: "9999999999",
      shippingAddress: null,
      lines: [
        {
          id: "line-brush",
          productId: "m22sw4dliwmp4wxt64s7l055",
          quantity: 1,
          unitPrice: 46,
          productName: "Rounded black painting brush",
          productCode: null,
          imageUrl: "",
          imageAlt: "brush",
          purchasedOption: "10 PIECE",
        },
        {
          id: "line-pots",
          productId: "pc6gvgwn2vwkofeh3q169srj",
          quantity: 1,
          unitPrice: 49,
          productName: "Empty paint pots (qty:5)",
          productCode: null,
          imageUrl: "",
          imageAlt: "pots",
          purchasedOption: null,
        },
      ],
    });

    expect(slip.items.map((item) => [item.name, item.quantity])).toEqual([
      ["Rounded black painting brush — 10 PIECE", 1],
      ["Empty paint pots (qty:5)", 1],
    ]);
  });
});
