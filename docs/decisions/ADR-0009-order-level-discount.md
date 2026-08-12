# ADR-0009: Discount is an order/estimate-level input, not a customer field

## Status

Accepted — 2026-08-12. Supersedes [ADR-0007](./ADR-0007-per-customer-discount-calculation.md)'s
per-customer framing (its discount formula and shared-pricing-path decisions
are unchanged and remain in force).

## Context

ADR-0007 modeled discount as a persistent fact about a customer
(`customers.discountBps`), set via a `propose_discount` tool that
hard-required a `customer_id`, written through V4's `PendingAction`
confirmation mechanism (ADR-0008) as its own `apply_discount` type. That
design followed directly from the user's own framing at the time ("tool for
applying discount for each customer it might vary").

Using the system in practice (`npm run simulate`) surfaced the problem: a
plain "apply 10% discount on the estimation" — with no customer named or
needed for the estimate itself — forced the agent to stop and ask for a
customer name before it could apply anything, because `propose_discount`'s
schema made `customer_id` mandatory. The user corrected the original
framing: discount is general, not customer-specific. It should be settable,
changeable, or removed freely on any estimate or order being built, with
exactly one restriction — once an order is actually created, its discount
is permanently locked.

## Decision

**Discount becomes a plain, optional `discountBps`/`discount_bps` parameter
on the two pricing entry points — `estimate_price` and `prepare_order` —
instead of a field read from or written to a customer.**

This was a smaller change than it might appear, because `calculateLineAmounts`
(`src/domain/money.ts`) already took `discountBps` as a bare parameter — it
never read anything off a customer object itself. The per-customer coupling
lived entirely at two call sites in `orderService.ts` (`buildPreparedOrder`
passing `customer.discountBps`, `estimatePrice` passing
`customer?.discountBps ?? 0`), which now pass `input.discountBps ?? 0`
instead. The 0-10,000 bps integer range check (previously in
`customerService.validateDiscountBps`, reachable only through
`propose_discount`) moved into the shared `buildPricedLines` helper, so both
pricing tools get `INVALID_DISCOUNT` validation from one place.

**Consequence: discount is no longer a standalone database write, so it no
longer needs its own confirmation step.** It only ever gets persisted as
part of `orders.discountPaise`/`order_items.discountPaise`, which already
goes through `prepare_order` → `confirm_pending_action`'s existing
`create_order` flow. This let the following be removed entirely rather than
adapted:

- The `propose_discount` tool (`src/agent/tools/proposeDiscount.ts`).
- `customerService.proposeDiscount`/`applyDiscount` and their supporting
  types/validation.
- `customerRepository.updateDiscount` (its only writer).
- The `apply_discount` `PendingAction` type, `pendingActionService`'s
  `preparePendingDiscount`, and `confirmPendingAction`'s corresponding
  branch.
- `customers.discountBps` (migration `0006_cultured_leader.sql` drops the
  column and narrows the `pending_action_type` Postgres enum from four
  values to three — `create_order`, `generate_invoice`, `create_customer`).

**The "locked after order creation" restriction needed no new enforcement
code.** There has never been an order-update tool of any kind — the
restriction already held by construction. This ADR only makes it an
explicit, documented rule (system prompt rule 13) rather than an accidental
byproduct of a missing feature.

**`createOrderPayloadSchema` (`pendingActionService.ts`) gained a required
`discountBps` field**, so the exact discount shown in a `prepare_order`
preview is what a later `confirm_pending_action` actually persists, not a
value silently re-defaulted to `0`.

## Alternatives considered

- **Hybrid: keep `customers.discountBps` as an optional default, let an
  order override it.** Rejected by explicit user choice — it would keep two
  discount sources to reconcile for a case that was never actually
  described as needed, adding complexity the corrected requirement doesn't
  call for.
- **Leaving `apply_discount` in the `pending_action_type` enum unused**
  instead of narrowing it via a migration that recreates the Postgres enum
  type. Rejected — an unused enum value with no corresponding code path is
  exactly the kind of drift `CLAUDE.md` asks migrations to prevent; Postgres
  has no `DROP VALUE`, so narrowing requires `drizzle-kit`'s
  recreate-the-type approach (cast the column to `text`, drop the old type,
  create the narrower type, cast back). Applied after confirming (and, for
  the 45 pre-existing local rows found, clearing) that no `pending_actions`
  row still had `type = 'apply_discount'`, since that cast fails on any
  value outside the new type.

## Consequences

- `estimate_price`/`prepare_order` tool schemas gained `discount_bps:
  z.number().optional()`. Neither tool requires a customer to apply a
  discount.
- The tool count drops from 13 to 12 (`propose_discount` removed); the
  `PendingAction` type count drops from four to three.
- The dashboard's Customers page no longer shows a discount column (there is
  nothing left to show — discount is never stored against a customer).
- A discount applied to one estimate has no effect on any other estimate or
  order — there is no persistent "current discount" anywhere. Each
  `estimate_price`/`prepare_order` call is a fresh, explicit statement of
  what discount (if any) applies, matching how `items` already worked.

## Date

2026-08-12
