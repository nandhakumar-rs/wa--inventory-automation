# ADR-0011: Invoice documents — discount snapshot and a deterministic gate on sending

## Status

Accepted — 2026-08-12.

## Context

Live WhatsApp testing produced an invoice document that was wrong in three
separate ways, all confirmed against the database and by extracting text
from rendered PDFs.

**A customer received another customer's invoice.** The user asked for "the
invoice of this order" (Nandhu, ₹1,07,616) and was sent **INV-1029 — ABC
Interiors, ₹4,720**, including that customer's billing address and phone.
The chain: the model had earlier fabricated the invoice number "INV-1029";
the `share_invoice_pdf` tool looked invoice numbers up **globally with no
scoping**; a real, unrelated invoice from two days earlier carried that
number; it was delivered. Prompt rules added the same day reduced the odds
of fabrication but could not make the send safe, because the tool trusted
whatever number it was handed.

**That invoice's item table was blank.** `ORD-1062` has zero rows in
`order_items` — stale V2-era data. The renderer was working correctly; it
was asked to render a document that should not exist.

**Discounted invoices printed a breakdown that could not add up.** `orders`
carries `discountPaise`; `invoices` did not. For ORD-2108 the PDF would show
Subtotal ₹96,000 + Tax ₹16,416 = ₹1,12,416 against a printed Total of
₹1,07,616 — short by exactly the ₹4,800 discount. The total was correct; the
line explaining it did not exist.

Also: the PDF carried **no order number at all**, so an invoice could not be
traced back to its order from the document itself.

## Decision

**1. Discount is snapshotted on the invoice.** `invoices.discount_paise` is
added and populated from the order at creation, with a migration backfill
(`UPDATE invoices SET discount_paise = orders.discount_paise FROM orders
WHERE invoices.order_id = orders.id`). Orders are immutable — there is no
order-update tool — so the order remains the correct source for historical
rows. The invoice already snapshotted subtotal/tax/total; omitting only the
discount is what made the figures irreconcilable, and CLAUDE.md requires
immutable snapshots for historical invoices.

The PDF prints a `Discount:` row between Subtotal and Tax, **only when
non-zero**, so undiscounted invoices are unchanged. `Order No:` is printed
under `Invoice No:`.

**2. Looking up an invoice and sending it are separate tools.**
`share_invoice_pdf` is replaced by:

- `find_invoice(invoice_number)` — global lookup returning the invoice
  number, order number, customer name, total and date. Sends nothing, and
  exposes no `pdfToken` or URL (the same boundary `get_invoice` enforces).
- `send_invoice_pdf(invoice_number)` — performs delivery.

**3. The confirmation requirement is enforced deterministically, not by
prompt.** `send_invoice_pdf` refuses unless that invoice number already
appears in an **assistant** message earlier in the same conversation
(`wasInvoiceShownInConversation`, reading the `messages` table). A number
the model invented or mistyped cannot pass, because it was never looked up
and therefore never displayed to the user. A user typing a number does not
satisfy the gate — only the assistant having shown it does.

This was chosen over prompt-only instruction because a model failing to
follow prompt rules is precisely what caused the incident. It lives in the
tool/service layer, so the CLI simulator inherits the same protection.

**4. An invoice with no line items is never rendered.**
`getInvoicePdfByNumber`/`getInvoicePdfByToken` return `INVOICE_HAS_NO_ITEMS`
rather than producing a blank-table tax invoice. This is what would have
stopped INV-1029 being delivered as an apparently valid document.

## Alternatives considered

- **Scope invoice lookup to the current conversation.** Strictly safer — a
  different customer's invoice becomes unreachable by construction.
  Rejected by explicit user choice: it would prevent re-sending an invoice
  from an earlier conversation over WhatsApp at all. The deterministic
  shown-in-conversation gate was adopted to recover most of the safety
  without that restriction.
- **Global lookup with a prompt rule to confirm first.** This is what the
  user asked for in spirit, but implementing the check only as prompt text
  would have left the same class of failure open. The gate implements the
  user's intent with a mechanism that does not depend on model compliance.
- **Reading the discount from the order at render time** instead of adding
  a column. Rejected: it would leave the invoice a partial snapshot, and
  diverge from how subtotal/tax/total are already handled.

## Consequences

- Tool count 13 → 14 (`share_invoice_pdf` removed; `find_invoice` and
  `send_invoice_pdf` added).
- Re-sending an invoice is now a two-step conversation: the user sees which
  order, customer and total they are about to receive before any document
  is sent.
- The automatic send immediately after `confirm_pending_action` →
  `generate_invoice` is unaffected: it does not route through these tools,
  and its reply contains the invoice number, which legitimately unlocks
  later re-sends of that same invoice.
- Pre-existing invoices for undiscounted orders are unchanged; those for
  discounted orders are corrected by the backfill.
- Stale zero-item orders remain in the database (out of scope) but can no
  longer produce a document.

## Date

2026-08-12
