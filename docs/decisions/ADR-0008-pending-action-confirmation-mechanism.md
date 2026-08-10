# ADR-0008: Pending-action confirmation mechanism

## Status

Accepted — 2026-08-10

## Context

V3 shipped with zero executable write path for orders/invoices, and — under live-testing pressure, post-V3 — two more writes (`create_customer`, `apply_discount`) were added as a deliberate, temporary exception: directly agent-callable, with the confirmation gate enforced only by the system prompt, not by any persisted, code-level state (`ADR-0006`). That gate proved unreliable in practice: `apply_discount`'s confirmation step failed to actually execute on 5 separate live attempts across the V3 post-completion session, even after prompt tuning aimed specifically at fixing it. `ADR-0006` itself named the intended fix: "when V4 is built, `create_customer` and `apply_discount` should be migrated onto the same deterministic `PendingAction` gate as orders/invoices."

PRD §11 defines a `PendingAction` domain entity (`id`, `conversationId`, `type`, `payload`, `status`, `idempotencyKey`, `expiresAt`, `executedAt`) and §13 (FR-4) requires: "Store a versioned pending action before asking for confirmation. Accept clear affirmative, cancellation, or modification intent. Reject expired, already executed, or missing pending actions. Bind confirmation to one conversation and pending action." The V4 exit check requires: "`Yes` twice creates one record; cancellation creates none; expiry is rejected; modification creates a new preview; concurrent confirmation attempts remain safe."

Three concrete design questions needed answers before implementation, all discussed directly with the user:

1. When the user replies "yes" in a later turn, how does the system know *which* pending action to act on, without the model needing to carry a raw id across turns (the exact class of bug already fixed once this session for customer/product ids, since raw ids are never shown to the user per system-prompt rule 7)?
2. Should `create_customer`/`apply_discount` migrate onto this same mechanism in V4, or stay on `ADR-0006`'s interim gate a while longer?
3. How much conversation history gets sent to the model on each turn, given a single admin/owner uses this system indefinitely — PRD explicitly requires minimizing what's shared with the model and keeping retention easy to reset.

## Decision

**1. Confirmation resolution is orchestrator-side, not model-side — the model supplies no id at all.**

`confirm_pending_action()` and `cancel_pending_action()` take empty input schemas. Both resolve "the single most recently created `pending_actions` row for this conversation" via `pendingActionRepository.findLatest(conversationId)` — deliberately not filtered to `status='pending'` at the query level, so the service layer can distinguish a genuinely missing action from one that's already been executed, cancelled, or expired, and map each to the correct PRD-required error code (`resolveActionable()` in `src/services/pendingActionService.ts`):

- no row at all, or the latest row is `cancelled` → `PENDING_ACTION_NOT_FOUND`
- the latest row is `expired`, or is `pending` but its `expiresAt` has passed (checked lazily at read time — nothing flips status on a timer) → `PENDING_ACTION_EXPIRED`
- otherwise (`pending` and not expired, or already `executed`) → proceed

This means a plain "yes"/"no" is bound to "whatever this conversation most recently proposed," matching FR-4's "bind confirmation to one conversation and pending action" without ever needing the model to reference an id.

**2. Confirming twice is safe by construction for three of the four action types — no special-cased "already executed" branch needed for confirm itself.** `createOrder` (its own `idempotencyKey`, `ADR-0002`), `createInvoice` (its own `orderId` uniqueness, `ADR-0003`), and `applyDiscount` (a plain `UPDATE`, naturally idempotent on repeat) already return the same successful result on a repeat call. `confirmPendingAction` always re-invokes the same deterministic executor, passing the same stored `idempotencyKey`/payload every time, regardless of whether the pending action's own `status` is already `executed`. `status`/`executedAt` are updated once, on the first successful run, and are informational afterward — not a gate.

`create_customer` is the one exception: its `INSERT` has no natural idempotency key (a name collision is always reported as `CUSTOMER_ALREADY_EXISTS`, by `ADR-0006`'s own deliberate design — never silently absorbed as success). So `confirmPendingAction`'s `create_customer` branch checks `status === "executed"` first and, if so, re-fetches the existing customer by normalized name instead of calling `createCustomer` again.

**3. `create_customer`/`apply_discount` migrate onto this mechanism in V4** (implemented across Steps 2–3), retiring `ADR-0006`'s interim exception. `preparePendingCustomer`/`preparePendingDiscount` join `preparePendingOrder`/`preparePendingInvoice` as the four ways a pending action gets created; the old direct-write tools (`create_customer`, `apply_discount`) are removed from the tool registry entirely once `confirm_pending_action` covers their case (Step 3) — `ADR-0006` is marked superseded at that point, not deleted.

**4. Cancelling an already-executed action is rejected; everything else resolves to `cancelled`.** `cancelPendingAction` uses the same `resolveActionable` resolution; if the latest row is `executed`, it returns `PENDING_ACTION_ALREADY_EXECUTED` (the one place this error code is actually reachable); a still-`pending` row transitions to `cancelled`.

**5. "Modify" is not a separate function or transition.** A quantity/detail change simply calls the matching `prepare*` function again with the updated payload, inserting a fresh row. The superseded row is left alone rather than explicitly cancelled — `findLatest`'s "most recent by `createdAt`" ordering means the new row is what any subsequent confirm/cancel acts on regardless, and the old row's own TTL naturally retires it. Rejected alternative: auto-cancelling the previous pending row on every new `prepare*` call — adds a write and a "was there a previous one for this conversation" query for a case the ordering-by-recency already handles safely, for a prototype whose primary user is a single admin unlikely to have multiple simultaneous pending actions in flight.

**6. One 15-minute TTL constant, reused for two purposes, not two separate constants.** `PENDING_ACTION_TTL_MS` (`src/services/pendingActionService.ts`) governs individual pending-action expiry. The same value governs whether an incoming message continues the most recent `conversations` row or starts a new one (idle-timeout rollover, implemented in Step 3's `conversationService.ts`) — deliberately not a separate, explicit "close this conversation" event triggered by a successful order creation. Reasoning: the natural PRD happy-path sequence (order created → agent offers an invoice → user replies) happens within seconds of order creation, well inside any reasonable idle window, so an instant close-on-order-creation trigger would risk cutting off that immediate follow-up before it happens. An idle timeout alone already produces "fresh start after an order is done" in the overwhelmingly common case, since the conversation naturally goes quiet once the user has nothing more to do — without a second mechanism that could misfire on the still-active happy path. Chosen with the user during V4 planning discussion, not unilaterally.

15 minutes is an invented, documented constant, same pattern as `MAX_TOOL_ITERATIONS`/the 15s OpenAI call timeout (`ADR-0005`) — reasonable for an interactive chat exchange, adjustable later without any architectural change.

## Alternatives considered

- **Model-supplied `pending_action_id`.** Rejected — would require either exposing raw ids to the model (breaks system-prompt rule 7) or restricting propose→confirm to a single model turn, which doesn't match a real preview-then-reply conversation where the user needs time to read and respond.
- **A human-readable reference number for pending actions** (like order numbers). Rejected as unnecessary complexity — pending actions live minutes, not the lifetime of a business record; `findLatest`'s recency-based resolution already gives the model everything it needs without inventing a second numbering scheme.
- **A `status='pending'`-filtered "latest" query**, deciding not-found vs. already-executed vs. expired by other means. Rejected during implementation — filtering out non-pending rows at the query layer collapses "never proposed anything" and "already executed" into the same observable `null` result, making `PENDING_ACTION_ALREADY_EXECUTED` structurally unreachable from `cancelPendingAction`. Querying the single latest row regardless of status and branching in the service layer correctly reproduces every PRD-listed error code.
- **Explicit conversation-close event on successful order creation, in addition to the idle timeout.** Rejected — see decision 6; the idle timeout alone covers the intended outcome without risking a premature close on the immediate invoice-offer follow-up PRD's own happy path describes.

## Consequences

- Every write in this system (`createOrder`, `createInvoice`, `createCustomer`, `applyDiscount`) is now reachable from the agent through exactly one path — `confirm_pending_action` — closing `ADR-0006`'s gap completely, not just for orders/invoices.
- `pendingActionService.ts` is the only place that calls any of the four deterministic write functions from agent-facing code; tools never call them directly.
- The conversation-boundary idle timeout means very long-idle conversations lose model-visible context after 15 minutes, by design — full history remains persisted in `messages` regardless (never deleted except by an explicit future reset), only what's *sent to the model* is bounded.
- `ADR-0006` is marked "Superseded by ADR-0008" once Step 3 removes the old direct-write tools, not before — its data-integrity content (uniqueness/concurrency handling) remains accurate and referenced, only its confirmation-gate section is superseded.

## Date

2026-08-10
