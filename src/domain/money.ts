export type LineAmountsInput = {
  unitPricePaise: number;
  quantity: number;
  taxRateBps: number;
};

export type Amounts = {
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
};

// All inputs are trusted to already be validated non-negative integers by
// the caller (prepareOrder) — this module only implements PRD §12's formula.
export function calculateLineAmounts({
  unitPricePaise,
  quantity,
  taxRateBps,
}: LineAmountsInput): Amounts {
  const subtotalPaise = unitPricePaise * quantity;
  // Convert basis points to a rate by dividing by 10,000 (1,800 bps = 18%),
  // then round half up to the nearest paise — the one rounding step PRD §12
  // requires, applied per line before any summing happens.
  const taxPaise = Math.round((subtotalPaise * taxRateBps) / 10_000);
  const totalPaise = subtotalPaise + taxPaise;

  return { subtotalPaise, taxPaise, totalPaise };
}

// Sums already-rounded per-line amounts per PRD §12's literal
// orderTaxPaise = sum(lineTaxPaise) — this does NOT re-round a combined
// subtotal, which can produce a different (wrong) result than summing the
// independently-rounded line taxes. See money.test.ts for a worked example.
export function calculateOrderTotals(
  lines: readonly Pick<Amounts, "subtotalPaise" | "taxPaise">[],
): Amounts {
  const subtotalPaise = lines.reduce(
    (sum, line) => sum + line.subtotalPaise,
    0,
  );
  const taxPaise = lines.reduce((sum, line) => sum + line.taxPaise, 0);
  const totalPaise = subtotalPaise + taxPaise;

  return { subtotalPaise, taxPaise, totalPaise };
}
