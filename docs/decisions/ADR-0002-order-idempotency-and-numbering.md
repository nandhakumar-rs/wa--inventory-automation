# ADR-0002: Order creation idempotency, concurrency, and numbering

## Status

Accepted — 2026-08-10

## Context

PRD V1 step 4 requires order creation to be transactional and idempotent, "for internal integration testing only" — no route or agent may call it before V4's confirmation flow exists. `CLAUDE.md` requires idempotency to be enforced by a database constraint (not only in-memory), and requires write correctness "under repeated and concurrent requests," with tests simulating both. The `orders` table already has a unique index on `idempotencyKey` (from V0) and a unique `orderNumber` column that needs a value at write time.

Two problems need a concrete answer: (1) how to generate a unique, human-readable `orderNumber` without a race condition, and (2) how to make `createOrder(input, idempotencyKey)` behave identically whether called once, called twice sequentially with the same key, or called twice concurrently with the same key.

## Decision

**1. Order numbers come from a Postgres sequence (`order_number_seq`, `pgSequence`), queried only inside the write transaction.**

```ts
export const orderNumberSeq = pgSequence("order_number_seq", { startWith: 1000 });
```

`nextval()` is called exactly once per successful `createOrder` write, inside the same transaction as the row inserts, formatted as `ORD-<n>`. It is **never** called from `prepareOrder`'s read-only path — sequences are non-transactional (a value is consumed even if the transaction that requested it later rolls back), so calling it during a no-op preview would silently advance order numbering on every preview call, an invisible side effect that would violate FR-3's "produce a complete preview without writing an order." Gaps in the sequence from rolled-back transactions are expected, standard Postgres behavior, not a bug to fix.

**2. `createOrder` validates and writes inside one transaction, closing the gap between reading and writing.**

`buildPreparedOrder(tx, input)` (the same function `prepareOrder` uses read-only) runs *inside* `db.transaction(async (tx) => {...})`, so the validating reads (customer/product lookups) and the row inserts happen on the same transaction handle. This means a product deleted between an earlier preview and this call is caught for real by the transaction's own read, not merely asserted by a separately-constructed test scenario. A validation failure inside the callback throws a small internal `ValidationAbort` sentinel (carrying the `Result.err`), caught outside `db.transaction()` and unwrapped back to a normal `Result` — relying on the standard "any throw inside the callback rolls back" behavior, so `createOrder`'s public signature stays throw-free for expected failures.

**3. Idempotency: pre-check by key, then rely on the unique constraint for the concurrent case.**

`createOrder(input, idempotencyKey)`:
1. `findByIdempotencyKey` — if a row already exists, return it as-is. **No re-validation, no re-computation** — the result is stable even if a product's price changed since the original call. This is a deliberate simplicity choice for V1's internal-only scope: idempotency here means "same key → same stored result," not "same key → re-verify the input still resolves the same way."
2. Otherwise, open the transaction described above. If two concurrent calls with the *same* key both pass step 1 before either commits, the second `insert` hits the unique constraint on `idempotencyKey` (Postgres error `23505`). The catch handler checks **both** `error.code === '23505'` **and** `error.constraint_name` against the known index name (`orders_idempotency_key_idx`) before treating it as "someone else already won" — any other constraint or code rethrows as a genuine infrastructure failure rather than being silently assumed safe. On a confirmed idempotency-key collision, it re-fetches and returns the winning transaction's row.
3. Different idempotency keys are never deduplicated by input content — two calls with different keys and identical items produce two distinct orders. Idempotency in this system is a property of the key, not the payload; a caller is responsible for reusing the same key for what it considers "the same request."

## Alternatives considered

- **Application-generated order numbers (e.g. `ORD-<timestamp>` or a max+1 query).** Rejected: timestamp-based numbers aren't guaranteed unique under concurrent writes without their own locking; a `SELECT MAX(...) + 1` pattern is exactly the race condition a sequence exists to avoid.
- **Comparing the stored payload on idempotency-key reuse and erroring on mismatch.** Rejected for V1: adds complexity (payload hashing/comparison) for a scenario that can't occur yet — there is no external caller who could reuse a key with different input before V4 wires up real confirmation. Revisit if V4's pending-action flow needs stronger guarantees.
- **Relying only on the pre-check (no unique-constraint catch-and-recover path).** Rejected: `CLAUDE.md` explicitly requires idempotency enforced by a DB constraint and correctness under concurrent (not just repeated) requests — a pre-check alone has a TOCTOU race between two concurrent callers.

## Consequences

- Order numbers may have gaps (from rolled-back transactions) but are never duplicated or reused — acceptable and expected for a human-readable reference number, not an accounting sequence.
- `createOrder`'s idempotent-retry path does no work beyond one indexed lookup — cheap, but means a caller cannot "fix" a bad request by retrying with the same key; they must use a new key.
- The `postgres.PostgresError` constraint-name check ties `createOrder` to the exact index name defined in `src/db/schema/orders.ts` (`orders_idempotency_key_idx`) — if that index is ever renamed, this check must be updated alongside it (not automatically caught by the type system, since it's a runtime string comparison against Postgres error metadata).

## Date

2026-08-10
