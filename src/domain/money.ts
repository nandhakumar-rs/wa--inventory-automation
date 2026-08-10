export type LineAmountsInput = {
  unitPricePaise: number;
  quantity: number;
  taxRateBps: number;
  // Optional, defaults to 0 — most calls have no customer discount. See
  // ADR-0007 for why discount is applied before tax.
  discountBps?: number;
};

export type Amounts = {
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
};

// All inputs are trusted to already be validated non-negative integers by
// the caller (prepareOrder) — this module only implements PRD §12's formula.
export function calculateLineAmounts({
  unitPricePaise,
  quantity,
  taxRateBps,
  discountBps = 0,
}: LineAmountsInput): Amounts {
  const subtotalPaise = unitPricePaise * quantity;
  // Convert basis points to a rate by dividing by 10,000 (1,800 bps = 18%),
  // rounding half up to the nearest paise at each step (PRD §12's one
  // rounding-step-per-figure rule, applied per line before any summing).
  // Discount is applied to the gross subtotal BEFORE tax — GST is charged
  // on the discounted (taxable) amount, matching standard invoicing
  // practice — then tax is calculated on what remains. See ADR-0007.
  const discountPaise = Math.round((subtotalPaise * discountBps) / 10_000);
  const taxableAmountPaise = subtotalPaise - discountPaise;
  const taxPaise = Math.round((taxableAmountPaise * taxRateBps) / 10_000);
  const totalPaise = taxableAmountPaise + taxPaise;

  return { subtotalPaise, discountPaise, taxPaise, totalPaise };
}

// Sums already-rounded per-line amounts per PRD §12's literal
// orderTaxPaise = sum(lineTaxPaise) — this does NOT re-round a combined
// subtotal, which can produce a different (wrong) result than summing the
// independently-rounded line taxes. See money.test.ts for a worked example.
export function calculateOrderTotals(
  lines: readonly Pick<
    Amounts,
    "subtotalPaise" | "discountPaise" | "taxPaise"
  >[],
): Amounts {
  const subtotalPaise = lines.reduce(
    (sum, line) => sum + line.subtotalPaise,
    0,
  );
  const discountPaise = lines.reduce(
    (sum, line) => sum + line.discountPaise,
    0,
  );
  const taxPaise = lines.reduce((sum, line) => sum + line.taxPaise, 0);
  const totalPaise = subtotalPaise - discountPaise + taxPaise;

  return { subtotalPaise, discountPaise, taxPaise, totalPaise };
}

// Presentation-only formatting — divides paise by 100 purely for display.
// Not a calculation: every figure passed in has already been computed by
// calculateLineAmounts/calculateOrderTotals. Kept in this module (rather
// than a separate formatting file) so it's the one place that ever divides
// a paise value, alongside the one place that ever rounds one.
export function formatPaiseAsInr(paise: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

// Presentation-only formatting — divides basis points by 100 to show a
// percentage (1,800 bps = 18%). Not a calculation for the same reason as
// formatPaiseAsInr above.
export function formatBpsAsPercent(bps: number): string {
  const percent = bps / 100;
  return `${Number.isInteger(percent) ? percent : percent.toFixed(2)}%`;
}

// Not a money value, but grouped with the other display-only formatters
// for the same reason: one place, reused by every tool that shows a
// product. stockQuantity is informational only (see schema comment) —
// this function only formats it, never interprets it as an order
// constraint.
export function formatStockDisplay(stockQuantity: number): string {
  return stockQuantity > 0 ? `${stockQuantity} in stock` : "Out of stock";
}
