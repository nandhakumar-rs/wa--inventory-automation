# ADR-0003: Invoice idempotency, numbering, and the confirmed-order requirement

## Status

Accepted — 2026-08-10 (numbering/concurrency sections completed in V2 Step 2)

## Context

PRD V2 requires that "a confirmed order produces one immutable invoice" (FR-6: "Generate an invoice only for an existing confirmed order. Permit at most one invoice for an order. Preserve invoice numbering and totals across retries."). The `invoices` table already exists from V0 with a `NOT NULL` FK `orderId` carrying a unique index (`invoices_order_id_idx`), and unique indexes on `invoiceNumber` and `pdfToken`. Unlike `orders`, the `invoices` table has no `idempotencyKey` column.

Three questions need a concrete, written answer before `invoiceService.ts` is implemented: (1) what "an existing confirmed order" actually requires `createInvoice` to check, (2) what serves as the idempotency key for invoice creation given there is no dedicated column for one, and (3) how invoice numbers are generated without a race condition (mirroring ADR-0002's order-numbering decision).

## Decision

**1. "Confirmed order" reduces to "order exists" — no runtime status check.**

`orders.status` (`src/db/schema/orders.ts`) is a Postgres enum, `pgEnum("order_status", ["confirmed"])`, with exactly one possible value today. Every row that can exist in the `orders` table already satisfies "confirmed" — the type system and the database schema make any other state unrepresentable. Per `CLAUDE.md`'s "do not add validation for scenarios that can't happen," `createInvoice` does not add an `if (order.status !== "confirmed")` branch; that would be dead code testing a condition the schema already forbids. `buildPreparedInvoice`'s only requirement is that an order with the given id exists (`ORDER_NOT_FOUND` otherwise).

This equivalence is enum-cardinality-dependent, not permanent: the moment a future version adds a second `orders.status` value (e.g. `cancelled`), this decision must be revisited and an explicit status check added. This ADR entry is the marker for that future review.

**2. `orderId` is the invoice's natural idempotency key — no separate column.**

An order can have at most one invoice, already enforced today by the `invoices_order_id_idx` unique index from V0. This is different from `orders`, which needs a dedicated `idempotencyKey` column because many orders can legitimately share the same customer/items combination and must still be distinguishable. For invoices, `orderId` itself already carries that guarantee, so `createInvoice(orderId: string)` takes one parameter, not `(input, idempotencyKey)` — reusing the existing unique index rather than adding a redundant column.

Consequently, calling `createInvoice(orderId)` again for an order that already has an invoice is treated as a **retry, not an error**: the existing invoice is returned as-is (`ok(existing)`), with no re-validation and no re-computation — mirroring `createOrder`'s idempotent-retry behavior exactly (ADR-0002 §3.1). Totals and the customer snapshot are never recomputed on retry, satisfying FR-6's "preserve invoice numbering and totals across retries" trivially, since the stored row is simply returned unchanged.

**3. `INVOICE_ALREADY_EXISTS` (PRD §17) is deliberately not added to the `ErrorCode` union.**

Because a repeat `createInvoice(orderId)` call for an order that already has an invoice returns success (the existing invoice), not an error, `INVOICE_ALREADY_EXISTS` would never actually be returned by any code path. This repeats the precedent ADR-0002 already established for `ORDER_ALREADY_EXISTS`, which PRD §17 also lists but V1's `errors.ts` never added, for the identical reason. Unreachable codes are not added to the union — `CLAUDE.md`'s "use exhaustive handling for finite status/intent unions" is easier to keep honest when every listed code is actually reachable from some call path.

**4. Invoice numbers come from a second Postgres sequence, queried only inside the write transaction.**

```ts
export const invoiceNumberSeq = pgSequence("invoice_number_seq", { startWith: 1000 });
```

Same mechanism and same rationale as `order_number_seq` (ADR-0002 §1): `nextval()` is called exactly once per successful `createInvoice` write, inside the same transaction as the row insert, formatted as `INV-<n>`. It is never called from a read-only path — no such path exists for invoice creation in V2 (there is no `prepareInvoice` preview function; PRD's V2 scope has no invoice-preview requirement, only creation). Gaps from rolled-back transactions are expected, standard Postgres behavior, not a bug.

**5. Concurrency: rely on the existing `invoices_order_id_idx` unique constraint, same catch-and-refetch pattern as ADR-0002.**

`createInvoice(orderId)`:
1. `findByOrderId` — if an invoice already exists for this order, return it (see decision 2).
2. Otherwise, open `db.transaction`, call `buildPreparedInvoice(tx, orderId)` inside it (closing the same TOCTOU gap ADR-0002 §2 closes for orders), generate the invoice number and a fresh `pdfToken`, and insert.
3. If two concurrent calls for the same `orderId` both pass step 1 before either commits, the second insert hits Postgres error `23505` on `invoices_order_id_idx`. The catch handler checks both `error.code === "23505"` and `error.constraint_name === "invoices_order_id_idx"` before treating it as "someone else already won" — any other constraint or code rethrows as a genuine infrastructure failure. On a confirmed collision, it re-fetches and returns the winning transaction's row.

## Alternatives considered

- **Adding a dedicated `idempotencyKey` column to `invoices`, mirroring `orders`.** Rejected: `orderId` already carries the exact uniqueness guarantee a dedicated key would provide, since the domain rule is "at most one invoice per order," not "at most one invoice per arbitrary caller-supplied key." A second column would duplicate an existing constraint for no behavioral gain.
- **Adding an explicit `order.status !== "confirmed"` check now, for forward-compatibility.** Rejected: `CLAUDE.md` explicitly disfavors validating conditions that cannot currently occur; the check would be untestable (no code path can produce a non-"confirmed" order today) and therefore unverifiable dead code. Deferred to whichever future version introduces a second status value.
- **Adding `INVOICE_ALREADY_EXISTS` to the union for PRD-literalism even though unused.** Rejected for the same reason V1 omitted `ORDER_ALREADY_EXISTS` — an error code with no reachable call site cannot be tested and invites confusion about what `createInvoice` actually returns.

## Consequences

- Invoice numbers may have gaps (from rolled-back transactions) but are never duplicated or reused, matching order-number behavior.
- `createInvoice`'s retry path does no work beyond one indexed lookup, exactly like `createOrder`'s.
- The `postgres.PostgresError` constraint-name check ties `createInvoice` to the exact index name defined in `src/db/schema/invoices.ts` (`invoices_order_id_idx`) — if that index is ever renamed, this check must be updated alongside it.
- If a future version adds a second `orders.status` value, this ADR's decision 1 must be revisited and an explicit status check added to `buildPreparedInvoice`.

## Date

2026-08-10
