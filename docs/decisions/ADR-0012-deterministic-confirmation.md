# ADR-0012: Confirm/Cancel button taps execute deterministically, without the model

## Status

Accepted — 2026-08-12. Partially supersedes [ADR-0010](./ADR-0010-whatsapp-interactive-messages.md).

## Context

Three separate live incidents had the agent tell the user a write had happened
when it had not:

1. After a new-customer confirmation, it reported that the customer *and* the
   order were created. Only the customer existed.
2. It reported "invoice INV-1029 has been generated". No such invoice had been
   created in that conversation; the number was fabricated.
3. Twice in one conversation it reported "The invoice for order *ORD-2297* has
   been generated successfully" — with **zero tool calls in those turns**, and
   both `generate_invoice` pending actions left at `status = pending`.

Incident 3 is decisive. The user's inbound message was literally `yes, confirm`
— the exact string `normalizeInboundMessage` produces when the **Confirm button
is tapped**. The user pressed a button with exactly one possible meaning, and
the model still did not call `confirm_pending_action`.

Each incident was answered with stronger prompt text: the CRITICAL preamble,
rule 5, rule 6, rule 14, rule 15, and an in-band `note` on the tool result. The
behaviour recurred anyway. The deployed model is `gpt-4.1-mini` against a
~11.5KB, 19-rule prompt; the user chose to keep that model, so the remedy had to
be structural.

Note what did *not* fail: the confirmation machinery itself. `PendingAction`
(ADR-0008) worked correctly throughout, and no incorrect data was ever written.
The failure was always the model's narration, plus the fact that a user's
unambiguous decision depended on the model to act on it.

## Decision

**A tapped Confirm/Cancel button is a human decision, not something to
interpret, and is executed directly by the channel adapter.**

CLAUDE.md's principle is "The AI interprets. Deterministic rules decide. Tools
execute. The human confirms writes." There is nothing to interpret in a button
press, so routing it through an LLM added risk while adding no capability.

1. `NormalizedInbound` carries `intent: "confirm" | "cancel" | null`, set only
   for this adapter's own two button ids. Typed text is always `null`, however
   affirmative it reads — typed confirmations still require interpretation and
   still go through the model.
2. On a tap, `handleInboundEvent` skips `runTurn` entirely and calls
   `confirmPendingAction`/`cancelPendingAction` directly, then persists the turn
   with `appendConversationTurn` exactly as a model turn would, so history and
   the ADR-0011 invoice-send gate stay consistent.
3. The reply is composed from the actual `ConfirmedPendingAction` result
   (`confirmationOutcome.ts`), never generated. What the user is told therefore
   always matches what the database did.

**Second guardrail: the pending state is shown from real data.** Previously
Confirm/Cancel buttons were attached based on *this turn's tool trace*, which
misses the failure exactly: a fabricated success runs no preview tool, so no
buttons appeared and the user had no way to complete the still-open action.
`buildOutboundReply` now also accepts the database-backed open pending action
(`findOpenPendingAction`, a deliberately non-mutating read) and attaches the
buttons and the "Nothing is created until you confirm" footer whenever one
exists. A fabricated success message now arrives contradicted by a Confirm
button, and one tap completes it deterministically.

**Third guardrail:** `prepare_order`, `propose_customer` and `propose_invoice`
now return `status: "preview_only"` plus an explicit note that nothing has been
created. This is a nudge, not a guarantee, and is not relied upon.

## Alternatives considered

- **Another prompt rule.** Rejected: this had already been tried five times
  across three incidents and kept failing.
- **Upgrading `OPENAI_MODEL`.** Offered explicitly; the user chose to stay on
  `gpt-4.1-mini` to avoid cost. That choice is what makes the deterministic path
  necessary rather than merely nice.
- **Routing typed confirmations deterministically too** (string-matching "yes",
  "go ahead", …). Rejected: that genuinely is interpretation, it is what the
  model is for, and naive matching would misfire on "yes, but change the
  quantity".
- **Detecting the false claim in the reply text and rewriting it.** Rejected as
  fragile; showing the true pending state alongside the message achieves the
  same protection without parsing prose.

## Consequences

- Tapping Confirm now always either performs the write or explains truthfully
  why it could not. The model cannot report otherwise because it is not asked.
- ADR-0010's "interactive replies are translated to equivalent free text so the
  orchestrator never changes" still holds for list replies and for the button
  *text*; Confirm/Cancel now additionally carry a structured intent that the
  adapter acts on. The orchestrator, tools and prompt remain unchanged.
- Button taps no longer produce conversational follow-ups authored by the model,
  so the post-confirmation messages are fixed text. For `create_order` that text
  explicitly offers an invoice, preserving the previous flow.
- A user who types "yes" instead of tapping still depends on the model, and is
  still exposed to the original failure — but now sees the Confirm button and
  truthful footer, so recovery is one tap away.

## Date

2026-08-12
