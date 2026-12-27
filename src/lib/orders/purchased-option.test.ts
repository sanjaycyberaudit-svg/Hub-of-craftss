import {
  formatPurchasedPackLineName,
  readPurchasedOptionFromMeta,
} from "./purchased-option";

const brushId = "m22sw4dliwmp4wxt64s7l055";
const powderId = "s6zs294z6v03v5n2srp0tiam";
const potsId = "pc6gvgwn2vwkofeh3q169srj";

const photoOrderMeta = {
  sizes: {
    [powderId]: "500 GRAM",
    [potsId]: "",
    [brushId]: "10 PIECE",
  },
  selections: {
    [powderId]: { group_mxyg4h57_yapwo: "500 GRAM" },
    [potsId]: {},
    [brushId]: { group_mxym80fk_kjjap: "10 PIECE" },
  },
};

describe("purchased option for packing lines", () => {
  it("reads the purchased variant from saved checkout meta", () => {
    expect(readPurchasedOptionFromMeta(photoOrderMeta, brushId)).toBe(
      "10 PIECE",
    );
    expect(readPurchasedOptionFromMeta(photoOrderMeta, powderId)).toBe(
      "500 GRAM",
    );
  });

  it("leaves products with no variant empty", () => {
    expect(readPurchasedOptionFromMeta(photoOrderMeta, potsId)).toBeNull();
    expect(readPurchasedOptionFromMeta(photoOrderMeta, "missing")).toBeNull();
    expect(readPurchasedOptionFromMeta({}, brushId)).toBeNull();
  });

  it("falls back to sizes when selections are missing", () => {
    expect(
      readPurchasedOptionFromMeta(
        { sizes: { [brushId]: "20 piece" } },
        brushId,
      ),
    ).toBe("20 PIECE");
  });

  it("prints the purchased option on the packing line", () => {
    expect(
      formatPurchasedPackLineName("Rounded black painting brush", "10 PIECE"),
    ).toBe("Rounded black painting brush — 10 PIECE");
    expect(formatPurchasedPackLineName("Empty paint pots (qty:5)", null)).toBe(
      "Empty paint pots (qty:5)",
    );
  });

  it("does not repeat an option already in the product name", () => {
    expect(
      formatPurchasedPackLineName("Pop casting powder 500 GRAM", "500 GRAM"),
    ).toBe("Pop casting powder 500 GRAM");
  });
});
