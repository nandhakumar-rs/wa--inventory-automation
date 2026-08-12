# ADR-0007: Per-customer discount calculation rule

## Status

Superseded by [ADR-0009](./ADR-0009-order-level-discount.md) — 2026-08-12. The
discount **formula and shared-pricing-path decisions below (§1-3) still
apply unchanged** — discount is still applied before tax, and `estimate_price`/
`prepare_order` still share one pricing path via `buildPricedLines`. What's
superseded is §4 and the framing throughout this document that discount is a
*stored, per-customer* field (`customers.discountBps`): it is now a plain,
freely-resuppliable input on the estimate/order itself, not read from or
written to the customer. See ADR-0009 for why and what changed.

Originally: Accepted — 2026-08-10

## Context

Per ADR-0006, customers can now have a stored per-customer discount rate (`customers.discountBps`). Applying it requires extending the single authoritative money-calculation module (`src/domain/money.ts`), which PRD §12 defines and `CLAUDE.md` explicitly protects: "the agent must never perform or override these calculations," and money/tax rounding must live "in one domain module." Three real decisions had to be made: where discount fits relative to tax, whether it applies consistently across every pricing path (estimate, preview, and actual order creation) or only some, and whether the already-tested V1 `buildPreparedOrder`/`createOrder` code path needed to change.

## Decision

**1. Discount is applied to the taxable amount before tax is calculated.**

```text
lineSubtotalPaise = unitPricePaise × quantity
lineDiscountPaise = round(lineSubtotalPaise × discountBps / 10,000)
lineTaxableAmountPaise = lineSubtotalPaise − lineDiscountPaise
lineTaxPaise = round(lineTaxableAmountPaise × taxRateBps / 10,000)
lineTotalPaise = lineTaxableAmountPaise + lineTaxPaise
```

This matches standard invoicing practice (GST/VAT is normally charged on the discounted price, not the gross price) and is the least surprising choice for a business owner reading an invoice. `calculateLineAmounts` (`domain/money.ts`) gained an optional `discountBps` parameter (default `0`) implementing this; `calculateOrderTotals` sums the new per-line `discountPaise` the same way it already summed `taxPaise` — no re-rounding at the order level, consistent with the existing "sum already-rounded lines" rule.

**2. Discount flows through one shared pricing path, not a separate one for estimates.**

Rather than duplicating product-lookup/validation/pricing logic between `prepare_order` and the new `estimate_price` tool, the per-line product pricing logic was extracted from `buildPreparedOrder` into a shared internal helper, `buildPricedLines(client, items, discountBps)`. `buildPreparedOrder` (customer always required) and the new `estimatePrice` (customer optional — omitting it produces a gross, no-discount estimate) both call it. This means a discount is applied identically whether previewing, estimating, or actually creating an order — there is no path where an estimate shows one number and a real order shows a different one for the same customer.

**3. The refactor preserves `buildPreparedOrder`'s existing behavior exactly when `discountBps` is 0 (the default for every pre-existing customer).**

The extraction was done carefully to keep the existing error-check order identical (empty-items check, then duplicate-line check, then customer lookup, then the now-shared product/pricing checks) — the full pre-existing V1/V2 test suite (95 tests) passed unchanged after the refactor, with no test modifications needed beyond adding the new `discountPaise: 0` field to a few exact-equality assertions in `money.test.ts` and `orderRepository.insertOrderWithItems`'s now-required `discountPaise` parameter in three direct-repository-call tests.

**4. Real order creation persists the discount, not just the preview.**

`orders.discountPaise` and `order_items.discountPaise` were added (both `NOT NULL DEFAULT 0`) so a created order's snapshot includes what discount was actually applied — consistent with the existing "preserve immutable customer/product/price/tax snapshots for historical orders" principle. Without this, a discount would show correctly in a preview but be silently lost the moment a real order was created.

## Alternatives considered

- **Discount after tax** (`total = subtotal + tax − discount`). Rejected — less standard, and would mean the "discount" doesn't reduce the GST charged, which most businesses and customers would find surprising for a percentage-off discount.
- **A separate, undiscounted calculation path for `estimate_price`.** Rejected — would duplicate `buildPreparedOrder`'s product-lookup/validation logic (`CLAUDE.md`: don't duplicate domain logic between tools), and would risk the estimate and the real order silently disagreeing for a discounted customer.
- **Making `customerId` fully optional throughout `buildPreparedOrder` itself** (instead of extracting a shared helper and keeping `buildPreparedOrder`'s own signature/behavior unchanged). Rejected as riskier — it would touch the already-tested, working V1 order-creation code path's actual signature and behavior directly, versus the chosen approach of extracting a helper underneath it with `buildPreparedOrder`'s external contract completely unchanged.

## Consequences

- `Amounts` (the return type of `calculateLineAmounts`/`calculateOrderTotals`) grew a `discountPaise` field. Every existing exact-equality (`toEqual`) test assertion on that type needed updating to include it — a one-time, mechanical change, not a behavioral one.
- `orderRepository.insertOrderWithItems`'s input type now requires a top-level `discountPaise` — the three tests that call it directly (bypassing the service layer, to prove rollback behavior) needed a one-line addition each.
- A future discount value entered for a customer takes effect on their *next* preview/estimate/order — it is never retroactively applied to already-created orders, consistent with those being immutable historical snapshots.

## Date

2026-08-10
