import {
  isCanceledOrderStatus,
  isPaidPaymentStatus,
  needsPaymentAttention,
} from "./paymentStatus";

describe("paymentStatus classifiers", () => {
  it("treats paid, success, and captured as paid", () => {
    expect(isPaidPaymentStatus("paid")).toBe(true);
    expect(isPaidPaymentStatus("SUCCESS")).toBe(true);
    expect(isPaidPaymentStatus("unpaid")).toBe(false);
  });

  it("treats both canceled spellings as closed", () => {
    expect(isCanceledOrderStatus("canceled")).toBe(true);
    expect(isCanceledOrderStatus("CANCELLED")).toBe(true);
    expect(isCanceledOrderStatus("pending")).toBe(false);
  });

  it("keeps still-open unpaid orders on the unpaid list", () => {
    expect(
      needsPaymentAttention({
        payment_status: "unpaid",
        order_status: "pending",
      }),
    ).toBe(true);
  });

  it("drops failed canceled unpaid orders from the unpaid list", () => {
    expect(
      needsPaymentAttention({
        payment_status: "unpaid",
        order_status: "canceled",
      }),
    ).toBe(false);
    expect(
      needsPaymentAttention({
        payment_status: "unpaid",
        order_status: "cancelled",
      }),
    ).toBe(false);
  });

  it("does not flag paid preparing orders as unpaid", () => {
    expect(
      needsPaymentAttention({
        payment_status: "paid",
        order_status: "PREPARING",
      }),
    ).toBe(false);
  });
});
