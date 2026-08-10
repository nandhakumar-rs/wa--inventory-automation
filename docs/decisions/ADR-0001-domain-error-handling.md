# ADR-0001: Domain error handling — Result/DomainError instead of throwing, and a repository/service split

## Status

Accepted — 2026-08-09

## Context

V0's services (`customerService.ts`, `productService.ts`) were one-line `db.select()` pass-throughs with no failure modes worth modeling. V1 introduces real domain logic that fails in expected, structured ways: a customer name matches nothing, matches several rows, a product is inactive, a quantity is invalid, an order request has duplicate or zero line items. The PRD (§13 FR-1/FR-2/FR-3) requires these to be "a structured not-found result instead of throwing an unhandled error" and "structured domain errors," and `CLAUDE.md` requires "stable domain error codes; do not branch on error-message strings" and "use typed domain errors for expected failures."

V1 also introduces multi-table transactional writes and idempotency-under-concurrency (Step 4), which is exactly the complexity `CLAUDE.md`'s architecture rules and the PRD's own architecture diagram (§9) anticipate when they say persistence modules own queries/migrations/transactions and business services own domain decisions/transactions/idempotency, as two separate boundaries. V0 didn't honor this split (queries were inlined in the service files), which was fine at pass-through scale but stops being fine once validation, transaction orchestration, and raw queries would otherwise live in the same file.

## Decision

**1. Never throw for expected domain failures; always return a `Result`.**

```ts
export type DomainError = Readonly<{
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
}>;

export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: DomainError };
```

`DomainError` is a plain readonly object, not a thrown `Error` subclass — it is never thrown, only returned, so it doesn't need a prototype chain or `instanceof` checks, compares cleanly with `toEqual` in tests, and serializes trivially at a future route/tool boundary (V3+). Every domain-facing function (search, resolve, prepare, create) returns `Result<T>`. Callers switch on `error.code` (a stable string union), never on `error.message`.

Real JavaScript exceptions are reserved exclusively for genuine infrastructure failures (DB connection loss, unexpected constraint violations not mapped to a known domain error) — these are bugs or outages, not expected business conditions, and should propagate/crash loudly rather than being silently absorbed into the `Result` type.

**2. Split persistence from business logic: `src/db/repositories/` owns raw Drizzle queries; `src/services/` owns validation, `Result`/error mapping, and transaction orchestration.**

Repositories are stateless modules of functions taking an explicit Drizzle client as their first parameter (`fn(client, ...args)`), where `client` is either the module-level `db` singleton or a transaction handle (`tx`) passed in by a service. This is what allows Step 3/4's order-preparation logic to run identically whether it's a read-only preview (`client = db`) or validating reads inside a write transaction (`client = tx`), without duplicating the validation logic.

## Alternatives considered

- **Throwing a custom `DomainError extends Error` class**, caught by callers. Rejected: adds `instanceof` branching, awkward `toEqual` comparisons in tests (message/stack noise), and conflates "expected business outcome" with "something broke" — the latter is exactly what real exceptions should be reserved for.
- **Keeping queries inlined in service files** (V0's pattern). Rejected for V1 specifically because Step 4 needs the same validation logic (`buildPreparedOrder`) to run against both `db` and a transaction handle `tx` — that requires repositories to be parameterized over the client, which in turn requires them to exist as a distinct layer.

## Consequences

- Every new domain function's happy/error paths are enumerable from its `Result<T>` return type — no hidden throw paths to discover by reading implementation.
- Slightly more boilerplate per function (an explicit `ok(...)`/`err(...)` wrap) than throwing would be, judged worth it for the stated benefits.
- `src/db/repositories/` becomes the single place raw Drizzle query syntax appears for customers/products/orders — `src/services/*.ts` should not import `@/db/schema` tables directly going forward, only repository functions.

## Date

2026-08-09
