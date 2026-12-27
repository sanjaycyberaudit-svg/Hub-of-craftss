import { isProductOutOfStock } from "./stock";

describe("isProductOutOfStock", () => {
  it("treats stock 0 as out of stock", () => {
    expect(isProductOutOfStock(0)).toBe(true);
  });

  it("keeps positive stock sellable", () => {
    expect(isProductOutOfStock(1)).toBe(false);
  });

  it("does not treat missing stock as out of stock", () => {
    expect(isProductOutOfStock(null)).toBe(false);
    expect(isProductOutOfStock(undefined)).toBe(false);
  });
});
