# ADR-0006: Interim prompt-gated write tools (customer creation, discount application)

## Status

Superseded by `ADR-0008` — 2026-08-10. `create_customer`/`apply_discount` have been migrated onto the real, persisted `PendingAction` confirmation mechanism described there; they are no longer directly agent-callable tools. This record is kept, not deleted, per its own "Consequences" section below, which named exactly this outcome as the intended next step.

## Context

V3's original design (PRD §9, §14; ADR-0005) drew a hard line: the agent's tool set is entirely read/preparation tools, and "the agent has no executable write path" was one of V3's own recorded exit-check conditions (`docs/dev-notes/v3.md`). Every actual write (`createOrder`, `createInvoice`) stays internal-only, reachable only from tests, pending V4's `PendingAction` machinery — a persisted, deterministic confirmation gate that survives across turns and cannot be bypassed by a model mistake.

Live usage surfaced two real needs this design didn't cover:

1. A user asking for an order for a customer who doesn't exist yet in the system had no path forward except "check the name" — every conversation was implicitly limited to the 3 seeded customers.
2. Per-customer pricing (a discount) has to be stored and settable somewhere, and "somewhere" needed to be decided.

Both were discussed directly with the user, including the exact trade-off this ADR records: build these two capabilities *now*, as directly agent-callable write tools, accepting that the confirmation gate for them is enforced only by the system prompt (the model's own behavior), not by persisted, code-level state — versus waiting for V4 to build both through the same real `PendingAction` gate orders/invoices will eventually use. The user chose to build now, for both.

## Decision

**Four new tools, in two propose/confirm pairs, are directly callable by the model:**

- `propose_customer(name, phone, billing_address)` (read-only preview) → `create_customer(name, phone, billing_address)` (write)
- `propose_discount(customer_id, discount_bps)` (read-only preview) → `apply_discount(customer_id, discount_bps)` (write)

The system prompt (`src/agent/systemPrompt.ts`, rules 13–14) instructs the model to always call the preview tool first, show it to the user, wait for an explicit confirmation reply, and only then call the write tool. **This is the entire confirmation mechanism.** There is no persisted pending-action record, no server-side state linking a specific preview to a specific subsequent write call, and nothing in the write tools themselves that verifies a preview actually happened or that the user actually confirmed. A model that ignores its instructions (or a prompt-injection attempt) could call `create_customer`/`apply_discount` directly, with no code-level barrier stopping it.

**What the write tools still enforce, independent of the confirmation-gate weakness:**

- Structural input validation (Zod schemas — non-empty name/phone/address; `discountBps` an integer 0–10,000).
- Business-rule validation (`CUSTOMER_ALREADY_EXISTS` on a normalized-name collision; `CUSTOMER_NOT_FOUND` for `apply_discount` on an unknown id; `INVALID_DISCOUNT` for an out-of-range rate).
- Database-level concurrency safety: `create_customer` pre-checks by normalized name, then relies on `customers_normalized_name_idx`'s unique constraint and a `postgres.PostgresError` code `23505` catch to handle the race case — the same pattern ADR-0002/ADR-0003 already established for orders/invoices. A name collision (whether caught by the pre-check or the race) is **always** reported as `CUSTOMER_ALREADY_EXISTS`, never silently treated as success — unlike order/invoice idempotency, there is no shared key that would make two `create_customer` calls "the same request," so a collision is always a genuine conflict requiring the agent to resolve it with the user, not a retry to absorb quietly.

So: the *data integrity* guarantees (no duplicate customers, no invalid discount values, no lost concurrent writes) are real and enforced in code exactly like every other write in this codebase. The *authorization* guarantee ("this write only happens because the user actually said yes") is not — it depends entirely on the model followingits instructions.

## Alternatives considered

- **Wait for V4.** The originally recommended option. Rejected by explicit user choice — the need was immediate, and V4 was judged to be too far out to block on.
- **A weaker "trust the model less" middle ground** (e.g., require the exact preview's fields to be echoed back byte-for-byte in the write call, or issue the preview tool a one-time token the write tool must present). Not built — it would raise the bar for a *mistake* to slip through, but does not close the fundamental gap: a model that intends to skip confirmation can still fabricate a matching echo or token just as easily as it could skip the preview call outright. It adds complexity without a real security property, so it wasn't worth building for an already-explicitly-accepted interim state.
- **No confirmation step at all** (model can call `create_customer`/`apply_discount` freely). Rejected — even without a code-level gate, forcing a preview call and an explicit-confirmation instruction meaningfully reduces the chance of an accidental write compared to no gate at all, at zero extra engineering cost.

## Consequences

- **V3's own recorded exit check ("the agent has no executable write path") is now stale.** `docs/dev-notes/v3.md` is updated to document this explicitly, not silently — the claim was true when V3 was completed and is deliberately no longer true, with this ADR as the reason why.
- Any future work in this area (e.g., a real WhatsApp deployment in V6) inherits this same weak gate for these two write paths specifically, unless V4 or a later version explicitly migrates them onto the real `PendingAction` mechanism.
- **When V4 is built, `create_customer` and `apply_discount` should be migrated onto the same deterministic `PendingAction` gate as orders/invoices**, and this interim prompt-only mechanism should be retired — this ADR's status should be updated to "Superseded by [V4 ADR]" at that time, not silently removed.
- Data-integrity guarantees (uniqueness, valid ranges, concurrency safety) are unaffected by the confirmation-gate weakness and remain fully enforced regardless of what triggers a write.

## Date

2026-08-10
