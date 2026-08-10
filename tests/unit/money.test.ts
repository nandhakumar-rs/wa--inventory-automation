import { describe, expect, it } from "vitest";

import { calculateLineAmounts, calculateOrderTotals } from "@/domain/money";

describe("calculateLineAmounts", () => {
  it("computes a whole-number case using real seed values (CHAIR-A)", () => {
    const result = calculateLineAmounts({
      unitPricePaise: 400_000,
      quantity: 3,
      taxRateBps: 1_800,
    });

    expect(result).toEqual({
      subtotalPaise: 1_200_000,
      discountPaise: 0,
      taxPaise: 216_000,
      totalPaise: 1_416_000,
    });
    expect(Number.isInteger(result.subtotalPaise)).toBe(true);
    expect(Number.isInteger(result.taxPaise)).toBe(true);
    expect(Number.isInteger(result.totalPaise)).toBe(true);
  });

  it("matches the PRD's worked example (10x CHAIR-A + 2x TABLE-B)", () => {
    const chairs = calculateLineAmounts({
      unitPricePaise: 400_000,
      quantity: 10,
      taxRateBps: 1_800,
    });
    const tables = calculateLineAmounts({
      unitPricePaise: 2_200_000,
      quantity: 2,
      taxRateBps: 1_800,
    });

    expect(chairs).toEqual({
      subtotalPaise: 4_000_000,
      discountPaise: 0,
      taxPaise: 720_000,
      totalPaise: 4_720_000,
    });
    expect(tables).toEqual({
      subtotalPaise: 4_400_000,
      discountPaise: 0,
      taxPaise: 792_000,
      totalPaise: 5_192_000,
    });

    const order = calculateOrderTotals([chairs, tables]);
    // Subtotal ₹84,000 / tax ₹15,120 / total ₹99,120 in paise.
    expect(order).toEqual({
      subtotalPaise: 8_400_000,
      discountPaise: 0,
      taxPaise: 1_512_000,
      totalPaise: 9_912_000,
    });
  });

  it("rounds a genuine .5 boundary half up", () => {
    // subtotal=25, tax = 25 * 200 / 10000 = 0.5 -> rounds up to 1.
    const result = calculateLineAmounts({
      unitPricePaise: 25,
      quantity: 1,
      taxRateBps: 200,
    });

    expect(result).toEqual({
      subtotalPaise: 25,
      discountPaise: 0,
      taxPaise: 1,
      totalPaise: 26,
    });
  });

  it("applies a discount to the taxable amount before tax, per ADR-0007", () => {
    // subtotal = 4,000,000; discount = 10% = 400,000;
    // taxable = 3,600,000; tax = 18% of taxable = 648,000;
    // total = 3,600,000 + 648,000 = 4,248,000.
    const result = calculateLineAmounts({
      unitPricePaise: 400_000,
      quantity: 10,
      taxRateBps: 1_800,
      discountBps: 1_000,
    });

    expect(result).toEqual({
      subtotalPaise: 4_000_000,
      discountPaise: 400_000,
      taxPaise: 648_000,
      totalPaise: 4_248_000,
    });
  });

  it("rounds a genuine .5 discount boundary half up", () => {
    // subtotal=25, discount = 25 * 200 / 10000 = 0.5 -> rounds up to 1.
    const result = calculateLineAmounts({
      unitPricePaise: 25,
      quantity: 1,
      taxRateBps: 0,
      discountBps: 200,
    });

    expect(result).toEqual({
      subtotalPaise: 25,
      discountPaise: 1,
      taxPaise: 0,
      totalPaise: 24,
    });
  });
});

describe("calculateOrderTotals", () => {
  it("sums already-rounded per-line tax, not a re-rounded combined subtotal", () => {
    // Each line: subtotal=5, tax = 5 * 1000 / 10000 = 0.5 -> rounds to 1.
    const line = calculateLineAmounts({
      unitPricePaise: 5,
      quantity: 1,
      taxRateBps: 1_000,
    });
    expect(line).toEqual({
      subtotalPaise: 5,
      discountPaise: 0,
      taxPaise: 1,
      totalPaise: 6,
    });

    const order = calculateOrderTotals([line, line]);

    // Correct (sum of rounded lines): 1 + 1 = 2.
    // Wrong-but-tempting (round of combined subtotal): round(10 * 1000 / 10000) = round(1.0) = 1.
    expect(order.taxPaise).toBe(2);
    expect(order).toEqual({
      subtotalPaise: 10,
      discountPaise: 0,
      taxPaise: 2,
      totalPaise: 12,
    });
  });

  it("returns integer zero totals for no lines", () => {
    const order = calculateOrderTotals([]);

    expect(order).toEqual({
      subtotalPaise: 0,
      discountPaise: 0,
      taxPaise: 0,
      totalPaise: 0,
    });
  });
});
