# ADR-0010: Skip WhatsApp Flows; use text plus interactive reply buttons/lists

## Status

Accepted — 2026-08-12.

## Context

PRD FR-8 and the V6 section specify sending "text responses and invoice
documents" over the WhatsApp Cloud API — no mention of WhatsApp Flows
(Meta's rich, multi-screen native-form feature) or of interactive
buttons/lists. Planning the rest of V6, the user asked directly whether
Flows are needed for a good user experience.

The existing system is built entirely around the LLM interpreting free
text:

- `runTurn` (`src/agent/orchestrator.ts`) takes and returns plain strings
  only; there is no structured-content concept anywhere in its type.
- `confirm_pending_action`/`cancel_pending_action`
  (`src/agent/tools/confirmPendingAction.ts`/`cancelPendingAction.ts`) take
  **zero arguments** by deliberate design (ADR-0008) — the model decides
  whether the user's free-text reply is affirmative/negative and calls the
  matching tool; the server resolves the most recent pending action for the
  conversation itself.
- Ambiguous customer/product matches (`pickSingleCandidate`,
  `src/domain/errors.ts`) are handed to the model as a structured candidate
  array, which the system prompt instructs it to render as a text list for
  the user to reply to by typing a name back.

WhatsApp Flows would require a Flow JSON schema, a separate encrypted
request/response endpoint, and Meta business verification — a materially
different interaction model (structured multi-screen forms) than a
conversational agent built to interpret arbitrary free text. Building it
would not improve the existing flow; it would sit alongside it as a second,
disconnected UI paradigm.

## Decision

**Skip WhatsApp Flows entirely.** Plain text remains the primary channel,
exactly as PRD FR-8 specifies. On top of it, WhatsApp's lightweight
**interactive messages** — reply buttons and list messages, not Flows — are
used in two specific places where they measurably improve the experience
without adding a second interaction model:

- **Confirm/cancel** — after a `prepare_order`/`propose_customer`/
  `propose_invoice` preview, send reply buttons ("Confirm" / "Cancel")
  alongside the text. A tap is translated at the channel-adapter boundary
  into the same short affirmative/negative text the model already handles
  (e.g. a button reply id maps to `"confirm"`/`"cancel"`) — the orchestrator
  sees ordinary text, unchanged.
- **Ambiguous match disambiguation** — when a search tool returns multiple
  candidates, send a list message with each candidate as a row. Selecting a
  row is translated into the candidate's display name text, fed in exactly
  as if the user had typed it back — the existing system-prompt
  disambiguation rules apply unchanged.

**This requires zero changes to the orchestrator, the system prompt, or any
agent tool's input schema.** All translation happens inside the WhatsApp
channel adapter (`src/channels/whatsapp/`), which only ever converts
*input/output shape*, never makes a business decision — consistent with
CLAUDE.md's "channel adapters do not contain order/invoice business logic"
rule. Plain text keeps working identically for any client that doesn't
render interactive messages, or any user who types instead of taps.

## Alternatives considered

- **Full WhatsApp Flows.** Rejected — heavy new subsystem (Flow JSON
  authoring, an RSA-encrypted data-exchange endpoint, Meta business
  verification for production use) built for structured wizard-style data
  collection, not a fit for a system whose entire value is an LLM
  interpreting natural language. Nothing in the current PRD requires
  structured multi-screen forms.
- **Plain text only, no interactive messages.** Considered as the safest,
  zero-scope-addition option (exactly PRD FR-8 as written). Rejected in
  favor of the interactive-buttons approach because it costs very little
  (no new infrastructure, no orchestrator changes) and meaningfully reduces
  ambiguity at the two points where a real write or a wrong-candidate pick
  is at stake — the same places CLAUDE.md is strictest about ("ambiguous
  customer/product matches require clarification, never guess"; "write
  operations require a valid, explicit confirmation path").

## Consequences

- `docs/product-prd.md` FR-8/V6 gets a short note recording interactive
  buttons/lists as an approved UX layer over the existing text-based
  confirm/cancel and disambiguation semantics — not a new requirement type,
  and not Flows.
- The WhatsApp channel adapter (built across V6 steps 3-4) must handle two
  inbound shapes (plain text, interactive reply) and two outbound shapes
  (plain text, plain text + buttons/list), all converging on the same
  orchestrator contract.
- If WhatsApp's list-message row limit (10) is ever exceeded by a real
  candidate set, the adapter falls back to a plain-text list — no failure
  mode where disambiguation becomes impossible.
- No Flow-specific code, dependency, or Meta configuration (Flow JSON,
  signing keys, a Flow data-exchange endpoint) is introduced anywhere in
  this project.

## Date

2026-08-12
