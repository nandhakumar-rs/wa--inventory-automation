# WhatsApp Business Operations Agent — Product Requirements Document

## Document control

| Field | Value |
| --- | --- |
| Working title | WhatsApp Business Operations Agent |
| Product type | Time-boxed technical and market-validation prototype |
| Initial vertical | Interior and furniture manufacturing |
| Owner | Nandhakumar |
| Status | Approved build plan |
| Created | 2026-08-09 |
| Primary build assistant | Claude Code |
| Source of truth | This PRD, the repository `CLAUDE.md`, decision records, and version dev notes |

## 1. Product summary

This prototype tests whether WhatsApp can become a conversational interface for a small business's operational software.

The owner should be able to send a natural-language request such as:

> Create an order for ABC Interiors for 10 Office Chair A and 2 Conference Table B.

The system resolves the customer and products, retrieves authoritative prices, calculates GST and totals using deterministic business logic, displays a confirmation summary, and creates the order only after explicit approval. It can then generate an invoice PDF and return it through WhatsApp. A dashboard displays the created order and invoice.

This is not a general-purpose chatbot and not a SaaS product. It is a focused proof that a repetitive order-to-invoice workflow can be operated safely through WhatsApp.

## 2. Problem

Many small businesses receive customer requirements in WhatsApp and then manually repeat the same work inside billing or business software:

1. Read the WhatsApp message.
2. Find the customer.
3. Find products and current prices.
4. Re-enter items and quantities.
5. Calculate totals and tax.
6. Create an order.
7. Generate an invoice.
8. Send the invoice back through WhatsApp.

This creates repetitive work, delays, and opportunities for quantity, price, customer, and invoice errors.

## 3. Product hypothesis

If a business owner can safely create an order and invoice by sending a normal WhatsApp message, businesses that currently re-enter WhatsApp requirements manually will recognize the value and agree to a discovery conversation or paid pilot.

The experiment tests two things:

- **Technical hypothesis:** A tool-calling agent can reliably translate a WhatsApp request into deterministic business operations without being trusted with pricing, calculations, or direct database access.
- **Market hypothesis:** A short demonstration will cause at least one relevant business owner to say that they perform a similar workflow manually or ask whether it can be adapted to their business.

## 4. Target users

### Primary prototype user

An owner or employee at a small interior or furniture manufacturing business who:

- receives requirements and order details through WhatsApp;
- repeatedly looks up customers, products, prices, and tax rates;
- enters the same information into billing software;
- generates and sends invoices manually;
- is already comfortable using WhatsApp but may not want to learn another complex interface.

### Future users, not part of this build

The same pattern may later apply to distributors, wholesalers, service businesses, retailers, and companies using Tally or another ERP. These are discovery directions, not requirements for the prototype.

## 5. Goals

1. Complete one order-to-invoice workflow through a real WhatsApp conversation.
2. Keep all financial calculations and database writes deterministic and testable.
3. Require explicit confirmation before order and invoice write operations.
4. Prevent duplicate orders and invoices when confirmations or webhooks are repeated.
5. Show the resulting order and invoice in a simple dashboard.
6. Generate a valid invoice PDF and return it through WhatsApp.
7. Use realistic synthetic data and avoid real customer/business data.
8. Produce a reliable 30–60 second demonstration for X and LinkedIn plus a deeper YouTube explanation.

## 6. Non-goals

The following are intentionally excluded:

- authentication and user accounts;
- multi-tenancy or multiple businesses;
- subscriptions or billing;
- roles and permissions;
- analytics, charts, themes, or elaborate settings;
- complete inventory management;
- payment collection and reminders;
- Tally, Busy, Zoho, CRM, or ERP integration;
- voice-note transcription;
- multilingual conversations;
- self-hosted LLM infrastructure;
- customer-facing support chatbot features;
- production use with real business or customer data;
- a landing page;
- a generic workflow builder.

No excluded feature should be implemented unless the PRD is deliberately revised after customer discovery.

## 7. Core product principles

1. **The AI interprets; deterministic code decides and executes.**
2. **The model never calculates prices, GST, totals, invoice numbers, or order status.**
3. **The model never receives unrestricted database access.**
4. **Every financial or persistent write requires explicit user confirmation.**
5. **A repeated message must not create a repeated business operation.**
6. **Ambiguity must produce a clarification question, not a guess.**
7. **Only the minimum data required for the current model call is shared with the model.**
8. **Synthetic data is used throughout the prototype and published demo.**
9. **Production-quality engineering is required inside the approved scope; production-scale features are not.**

## 8. Primary user journey

### Happy path

1. The owner sends an order request through WhatsApp.
2. The webhook validates and normalizes the inbound message.
3. The agent identifies the intent and calls read-only search tools.
4. The business service resolves authoritative customer/product records.
5. The order service calculates line subtotals, tax, and final total.
6. The system stores an expiring pending action.
7. The agent shows the complete order summary and requests confirmation.
8. The owner replies `Yes`.
9. The orchestrator atomically creates one order and marks the pending action executed.
10. The agent offers to generate an invoice.
11. The owner replies `Yes`.
12. The invoice service creates one invoice and one PDF.
13. The WhatsApp service returns the invoice document.
14. The dashboard displays the order and invoice.

### Example conversation

```text
Owner:
Create an order for ABC Interiors:
10 Office Chair A
2 Conference Table B

Agent:
ABC Interiors

10 × Office Chair A — ₹40,000
2 × Conference Table B — ₹44,000
Subtotal — ₹84,000
GST — ₹15,120
Total — ₹99,120

Create this order?

Owner:
Yes

Agent:
Order #1042 created.
Generate invoice?

Owner:
Yes

Agent:
Invoice INV-1042 generated.
[invoice.pdf]
```

## 9. System architecture

```text
WhatsApp / local simulator
        |
        v
Message adapter and session resolver
        |
        v
Agent orchestrator
        |
        v
Strict tool contracts
        |
        v
Business service layer
        |
        +----> PostgreSQL
        |
        +----> Invoice PDF service
```

### Architectural boundaries

#### Message adapters

Normalize messages from the local simulator or WhatsApp into one internal message type. Channel-specific code must not contain order or invoice business logic.

#### Agent orchestrator

Owns prompts, tool selection, conversation state, clarification, and response generation. It cannot import the database client or perform money calculations.

#### Tool layer

Exposes small, validated operations to the agent. Tool input and output are structured and versioned. Tools delegate to business services.

#### Business service layer

Owns authoritative customer/product lookup, money calculations, order lifecycle, confirmation execution, invoice creation, and idempotency.

#### Persistence layer

Owns schema, migrations, queries, and transactions. Route handlers, UI components, and prompts must not contain direct database queries.

## 10. Technology stack

| Area | Choice |
| --- | --- |
| Application | Next.js App Router with TypeScript |
| UI | Tailwind CSS and shadcn/ui |
| Database | PostgreSQL |
| ORM/migrations | Drizzle ORM |
| Runtime validation | Zod |
| Agent | OpenAI API with tool calling; model selected through environment configuration |
| WhatsApp | Meta WhatsApp Cloud API |
| PDF | Server-side PDF generation using a maintained Node-compatible library selected and documented in V2 |
| Unit/integration tests | Vitest |
| Browser workflow tests | Playwright, introduced only when the dashboard exists |
| Local database | Docker PostgreSQL |
| Deployment | Public Node-compatible host selected before V7 |

Exact dependency versions must be pinned by the lockfile. Major dependency choices and changes require a decision record.

## 11. Domain model

### Customer

| Field | Notes |
| --- | --- |
| `id` | Internal UUID |
| `name` | Required display name |
| `normalizedName` | Searchable normalized representation |
| `phone` | Fictional demo value only |
| `billingAddress` | Fictional demo value only |
| `createdAt`, `updatedAt` | Audit timestamps |

Discount is not a customer field — see the Order table below and
`docs/decisions/ADR-0009-order-level-discount.md`.

### Product

| Field | Notes |
| --- | --- |
| `id` | Internal UUID |
| `sku` | Unique business identifier |
| `name` | Required display name |
| `normalizedName` | Searchable normalized representation |
| `unitPricePaise` | Integer paise; never floating-point currency |
| `taxRateBps` | Basis points; `1800` means 18% |
| `stockQuantity` | Added post-V3. Informational display only — not authoritative inventory management (excluded by §6); never read, reserved, or decremented by order/invoice creation |
| `active` | Inactive products cannot be ordered |
| `createdAt`, `updatedAt` | Audit timestamps |

### Order

| Field | Notes |
| --- | --- |
| `id` | Internal UUID |
| `orderNumber` | Unique human-readable identifier |
| `customerId` | Customer reference |
| `status` | `confirmed` for created prototype orders; future states are excluded |
| `subtotalPaise` | Deterministically calculated |
| `discountPaise` | Added post-V3. Aggregate discount snapshot at creation time — the `discount_bps` supplied on the `prepare_order` call that created this order, not read from any stored customer field (§12, `docs/decisions/ADR-0009-order-level-discount.md`) |
| `taxPaise` | Deterministically calculated |
| `totalPaise` | Subtotal minus discount plus tax |
| `idempotencyKey` | Unique key preventing duplicate creation |
| `createdAt`, `updatedAt` | Audit timestamps |

### Order item

Order items preserve immutable snapshots so later product edits cannot change historical totals.

| Field | Notes |
| --- | --- |
| `id` | Internal UUID |
| `orderId` | Order reference |
| `productId` | Original product reference |
| `skuSnapshot` | SKU at order time |
| `nameSnapshot` | Product name at order time |
| `quantity` | Positive integer |
| `unitPricePaise` | Unit price at order time |
| `taxRateBps` | Tax rate at order time |
| `subtotalPaise` | Unit price multiplied by quantity |
| `discountPaise` | Added post-V3. Line-level discount snapshot at order time (§12) |
| `taxPaise` | Calculated per defined rounding rule, on the amount after discount |
| `totalPaise` | Subtotal minus discount plus tax |

### Invoice

| Field | Notes |
| --- | --- |
| `id` | Internal UUID |
| `invoiceNumber` | Unique human-readable identifier |
| `orderId` | Unique; an order can have at most one invoice in this prototype |
| `customerSnapshot` | Immutable billing details used on the PDF |
| `subtotalPaise`, `taxPaise`, `totalPaise` | Copied from the confirmed order |
| `pdfToken` | Opaque token for controlled document retrieval |
| `createdAt` | Invoice creation timestamp |

### Conversation and message

Stores channel-independent conversation state required to process follow-up answers. Message content retention must be minimized and easy to reset.

### Pending action

| Field | Notes |
| --- | --- |
| `id` | Internal UUID |
| `conversationId` | Owning conversation |
| `type` | `create_order` or `generate_invoice` |
| `payload` | Validated, versioned JSON required to execute the action |
| `status` | `pending`, `executed`, `cancelled`, or `expired` |
| `idempotencyKey` | Unique execution key |
| `expiresAt` | Confirmation expiry |
| `executedAt` | Execution timestamp when applicable |

### Webhook event

Stores the unique Meta message/event identifier and processing status to make webhook retries safe.

## 12. Money and tax rules

All money values are stored and calculated as integer paise.

```text
lineSubtotalPaise = unitPricePaise × quantity
lineDiscountPaise = round(lineSubtotalPaise × discountBps / 10,000)
lineTaxableAmountPaise = lineSubtotalPaise − lineDiscountPaise
lineTaxPaise = round(lineTaxableAmountPaise × taxRateBps / 10,000)
lineTotalPaise = lineTaxableAmountPaise + lineTaxPaise

orderSubtotalPaise = sum(lineSubtotalPaise)
orderDiscountPaise = sum(lineDiscountPaise)
orderTaxPaise = sum(lineTaxPaise)
orderTotalPaise = orderSubtotalPaise − orderDiscountPaise + orderTaxPaise
```

`discountBps` (added post-V3; formula fixed by `docs/decisions/ADR-0007-per-customer-discount-calculation.md`, sourcing changed by `docs/decisions/ADR-0009-order-level-discount.md`) is a basis-points rate applied to the taxable amount **before** tax — tax is charged on the discounted amount, matching standard invoicing practice. It is a plain, optional input on `estimate_price`/`prepare_order` — not tied to any customer — defaulting to `0` (no discount) when omitted, so this is a strict extension of the original formula, not a breaking change.

The rounding method must be implemented once in the money domain module, documented beside the formula, and covered by boundary tests. The agent must never perform or override these calculations.

## 13. Functional requirements

### FR-1: Customer search

- Search by exact or partial normalized name.
- Return a deterministic list of candidates.
- Never silently select between multiple plausible matches.
- Return a structured not-found result instead of throwing an unhandled error.

### FR-2: Product search

- Search active products by SKU or normalized name.
- Return authoritative price and tax data from the database.
- Treat ambiguous matches as a clarification requirement.
- Never allow the model to supply or override database pricing.

### FR-3: Order preparation

- Validate customer, products, quantities, active status, and duplicate line items.
- Calculate totals using the shared money module.
- Produce a complete preview without writing an order.
- Return structured domain errors.

### FR-4: Confirmation

- Store a versioned pending action before asking for confirmation.
- Accept clear affirmative, cancellation, or modification intent.
- Reject expired, already executed, or missing pending actions.
- Bind confirmation to one conversation and pending action.

### FR-5: Order creation

- Create the order and items in one database transaction.
- Require a valid pending action.
- Enforce an idempotency key at the database level.
- Persist immutable customer/product/price/tax snapshots where required.

### FR-6: Invoice creation

- Generate an invoice only for an existing confirmed order.
- Permit at most one invoice for an order.
- Preserve invoice numbering and totals across retries.
- Generate a valid PDF with synthetic business/customer details.

### FR-7: Dashboard

- Display Customers, Products, Orders, and Invoices.
- Show order items, quantities, prices, GST, totals, and status.
- Provide a working PDF action for invoices.
- Reflect new orders/invoices without a manual page refresh.
- Include loading, empty, and recoverable error states.

### FR-8: WhatsApp integration

- Complete webhook verification.
- Validate webhook signatures using the raw request body and app secret.
- Normalize supported inbound text messages.
- Deduplicate Meta webhook retries.
- Send text responses and invoice documents.
- Keep channel failure separate from business-operation success so a retry does not recreate an order.

Note (ADR-0010, 2026-08-12): "text responses" includes WhatsApp's
lightweight interactive messages (reply buttons for confirm/cancel, list
messages for ambiguous-match disambiguation) as a UX layer over the same
text-based confirm/cancel and disambiguation semantics already defined
elsewhere in this document — not a new requirement type, and not WhatsApp
Flows. Full WhatsApp Flows are explicitly out of scope: see ADR-0010 for
the reasoning.

### FR-9: Local simulator

- Exercise the same orchestrator and services as WhatsApp.
- Avoid simulator-only business logic.
- Make conversations resettable for repeatable tests and recordings.

## 14. Agent tools

### Read and preparation tools

- `search_customer(query)`
- `search_product(query)`
- `list_products()` — added post-V3, based on live testing: without it, a user who does not already know an exact product name/SKU has no way to discover what is orderable before composing a request. Returns every active product's SKU, name, price, tax rate, and stock level.
- `get_product(product_id)` — added post-V3, alongside `list_products()`. Returns full detail for one already-identified product (SKU, name, price, tax rate, stock, active status). Stock is informational only — no tool, service, or order/invoice creation path reads, reserves, or decrements it; this is deliberately not "complete inventory management" (§6 non-goal).
- `estimate_price(items, customer_id?, discount_bps?)` — added post-V3. A rough price quote for products/quantities, not requiring a resolved customer (unlike `prepare_order`). `discount_bps` (0–10,000) is a plain, optional discount — not tied to any customer (`docs/decisions/ADR-0009-order-level-discount.md`), freely re-suppliable on every call. Never writes.
- `prepare_order(customer_id, items, discount_bps?)` — since V4, also persists a `create_order` `PendingAction` for the current conversation (see below). `discount_bps` is settable/changeable/removable on every call up until the order is confirmed; once confirmed, it is permanently locked into the order's snapshot with no update path.
- `get_order(order_id)`
- `get_invoice(invoice_id)`
- `propose_customer(name, phone, billing_address)` — read-only preview, checks for a name collision. Since V4, also persists a `create_customer` `PendingAction`.
- `propose_invoice()` — added in V4. No arguments — resolves the order most recently confirmed in the current conversation itself (via the `create_order` `PendingAction`'s own idempotency key), so the model never needs a raw order id across turns. Persists a `generate_invoice` `PendingAction`.

### Write operations — the confirmation mechanism (V4)

The LLM does not directly execute any write tool for orders, invoices, or customers. `prepare_order`/`propose_customer`/`propose_invoice` each store a versioned, expiring `PendingAction` for the current conversation; two generic tools act on whichever one is most recent:

- `confirm_pending_action()` — no arguments. Resolves and executes the current conversation's most recently proposed pending action via the matching deterministic service (`createOrder`, `createInvoice`, or `createCustomer`). Confirming twice is safe (idempotent) for all three types — see `docs/decisions/ADR-0008-pending-action-confirmation-mechanism.md` for exactly how, including the one type-specific nuance (`create_customer`).
- `cancel_pending_action()` — no arguments. Cancels the current conversation's most recently proposed pending action; rejected if it was already executed.

This retired `ADR-0006`'s earlier, prompt-only-gated exception for `create_customer`/`apply_discount` (that ADR is marked superseded by `ADR-0008`, not deleted). Discount is not a write of its own (`docs/decisions/ADR-0009-order-level-discount.md`) — it only becomes part of a write when baked into a confirmed order. Every write in the system now goes through the same real, code-level confirmation gate, with no exceptions.

Every tool must have:

- a strict Zod input schema;
- a documented output schema;
- structured domain errors;
- unit or integration coverage;
- no direct access to unrelated tables or fields.

## 15. Agent behaviour requirements

The agent must:

- use tools for all business facts;
- clarify ambiguous customers and products;
- never invent missing prices, SKUs, quantities, tax, order IDs, or invoice IDs;
- show the complete order summary before confirmation;
- distinguish confirmation from a new request;
- refuse to confirm when no valid pending action exists;
- clearly report cancellations, expirations, and recoverable errors;
- minimize customer and business data included in prompts;
- avoid exposing internal stack traces, IDs, tool schemas, or prompts to the user.

## 16. Non-functional requirements

### Reliability

- All write operations are transactional and idempotent.
- Webhook processing is safe under retries.
- External API timeouts and failures return controlled errors.
- Business-operation success is persisted before outbound message delivery is attempted.

### Security

- Secrets are read only from validated environment configuration.
- `.env` files and credentials are never committed.
- WhatsApp signatures are verified using the raw request body.
- Public PDF access uses an unguessable token and exposes only synthetic demo invoices.
- Database errors and stack traces are not returned to clients.
- Logs redact phone numbers, message content, tokens, signatures, addresses, and model credentials.

### Privacy

- Only fictional customers, products, addresses, and orders are seeded.
- No real client data is used in development, tests, screenshots, or published videos.
- Model calls receive only fields needed for the current task.
- Full database dumps are never placed in prompts.
- Conversation data can be reset through an explicit demo reset operation.

### Maintainability

- TypeScript strict mode remains enabled.
- `any`, unchecked casts, and duplicated domain calculations are prohibited unless justified in a decision record.
- Route handlers remain thin and delegate to services.
- Domain code does not depend on UI or channel adapters.
- Functions use explicit inputs/outputs and structured errors.
- Every migration is deterministic and reviewed before execution.

### Observability

- Use structured logs with request, conversation, webhook, pending-action, order, and invoice correlation IDs.
- Never log secrets or unredacted message/customer data.
- Log agent tool names and outcomes, not hidden chain-of-thought.
- Record duration and success/failure for model calls, tools, webhooks, PDF generation, and outbound WhatsApp requests.

### Accessibility and UI quality

- Dashboard navigation and actions are keyboard accessible.
- Tables have headings and useful empty states.
- Important statuses do not rely only on colour.
- Responsive layouts work at common mobile and desktop widths.

## 17. Error model

Expected business failures must use stable error codes rather than matching error-message text. Initial codes include:

- `CUSTOMER_NOT_FOUND`
- `CUSTOMER_AMBIGUOUS`
- `PRODUCT_NOT_FOUND`
- `PRODUCT_AMBIGUOUS`
- `PRODUCT_INACTIVE`
- `INVALID_QUANTITY`
- `PENDING_ACTION_NOT_FOUND`
- `PENDING_ACTION_EXPIRED`
- `PENDING_ACTION_ALREADY_EXECUTED`
- `ORDER_ALREADY_EXISTS`
- `ORDER_NOT_FOUND`
- `INVOICE_ALREADY_EXISTS`
- `CUSTOMER_ALREADY_EXISTS` — added post-V3, for `create_customer`'s normalized-name collision check
- `INVALID_DISCOUNT` — added post-V3, for `estimate_price`/`prepare_order`'s `discount_bps` range validation (0–10,000 bps); originally raised by `propose_discount`/`apply_discount` before `docs/decisions/ADR-0009-order-level-discount.md`
- `WEBHOOK_SIGNATURE_INVALID`
- `WEBHOOK_EVENT_ALREADY_PROCESSED`
- `MODEL_UNAVAILABLE`
- `WHATSAPP_DELIVERY_FAILED`

Expected domain errors map to safe user-facing responses. Unexpected errors are logged with correlation IDs and return a generic response.

## 18. Seed data

The default dataset must remain fictional and deterministic.

### Customers

- ABC Interiors
- Kumar Designs
- Modern Spaces

### Products

- Office Chair A — SKU `CHAIR-A` — ₹4,000 — 18% GST
- Conference Table B — SKU `TABLE-B` — ₹22,000 — 18% GST
- Wardrobe W12 — SKU `WARDROBE-W12` — ₹30,000 — 18% GST

Seed scripts must be idempotent and safe to run multiple times.

## 19. Evaluation scenarios

The project maintains a versioned evaluation fixture with at least these scenarios:

1. Exact customer and product names.
2. Partial customer name.
3. Partial product name with one clear match.
4. Unknown customer.
5. Unknown product.
6. Ambiguous product.
7. Missing quantity.
8. Multiple items with different quantities.
9. Cancellation before order creation.
10. Quantity modification before confirmation.
11. Repeated `Yes` confirmation.
12. Confirmation after expiry.
13. Repeated invoice-generation request.
14. Duplicate WhatsApp webhook event.
15. WhatsApp delivery failure after a successful order write.

Each applicable version records exact pass/fail results in its development note. Expected results must not be reported as actual results.

## 20. Version plan

### V0 — Fake business foundation

**Outcome:** A local application with schema, migrations, and deterministic fictional customers/products.

**Steps:**

1. Initialize the application, strict TypeScript, configuration validation, and local PostgreSQL.
2. Add Customer, Product, Order, OrderItem, and Invoice schema/migrations.
3. Add deterministic idempotent seed data.
4. Add a small read path proving customers and products can be retrieved.

**Exit check:** A clean database migrates; seeding twice creates no duplicates; seeded values are verified through tests/read output; no agent, WhatsApp, or dashboard code exists.

### V1 — Deterministic order engine

**Outcome:** Business services search records, prepare totals, and create an order without an LLM.

**Steps:**

1. Implement normalized customer and product search.
2. Implement shared integer-money and GST calculations.
3. Implement validated order preparation.
4. Implement transactional, idempotent order creation for internal integration testing only; do not expose it to the agent or a public route before V4 confirmation exists.
5. Add unit and database integration tests.

**Exit check:** Valid totals match expected fixtures; invalid or ambiguous inputs write nothing; a transaction rollback leaves no partial records; an idempotency retry returns the same operation result.

### V2 — Invoice generation

**Outcome:** A confirmed order produces one immutable invoice and valid PDF.

**Steps:**

1. Finalize the confirmed-order requirement and invoice uniqueness rules.
2. Implement transactional invoice creation and numbering.
3. Select and document the PDF dependency.
4. Generate and expose the PDF through an opaque token.
5. Add invoice/PDF tests and manual visual verification.

**Exit check:** Invalid orders cannot be invoiced; retrying does not duplicate; PDF totals match the order; generated PDF opens and is visually usable.

### V3 — Agent without WhatsApp

**Outcome:** A local simulator interprets messages and produces order previews using read/preparation tools only.

**Steps:**

1. Define channel-independent message/session contracts.
2. Define strict agent tool schemas and adapters.
3. Implement the prompt and tool-calling orchestration loop.
4. Add a minimal CLI/developer simulator.
5. Run and record the predefined interpretation evaluation.

**Exit check:** Required prompts produce the expected preview or clarification; the agent invents no business facts; the agent has no executable write path.

### V4 — Confirmation and safe writes

**Outcome:** The agent creates orders/invoices only through persistent, expiring, idempotent confirmation actions.

**Steps:**

1. Add Conversation, Message, and PendingAction persistence.
2. Implement prepare, confirm, cancel, modify, and expire transitions.
3. Bind deterministic order execution to confirmed pending actions.
4. Add the invoice follow-up and confirmation path.
5. Test concurrent/repeated confirmations and invalid states.

**Exit check:** `Yes` twice creates one record; cancellation creates none; expiry is rejected; modification creates a new preview; concurrent confirmation attempts remain safe.

### V5 — Business dashboard

**Outcome:** Customers, products, orders, and invoices are visible and new operations appear without a manual refresh.

**Steps:**

1. Build the dashboard shell and navigation.
2. Add read-only Customer and Product views.
3. Add Order list/detail views.
4. Add Invoice list/detail and PDF action.
5. Add bounded refresh behaviour, states, accessibility, and UI tests.

**Exit check:** Simulator-created records appear automatically; totals/details are correct; invoice PDFs open; mobile/desktop and keyboard checks pass.

### V6 — WhatsApp Cloud API

**Outcome:** A real WhatsApp test message exercises the tested orchestration path and receives responses/documents.

**Steps:**

1. Implement webhook verification and raw-body signature validation.
2. Persist and deduplicate webhook events.
3. Normalize inbound messages and resolve conversations.
4. Send text responses and invoice documents.
5. Test retry, timeout, and delivery-failure boundaries.

**Exit check:** A real phone completes request, preview, confirmation, order, invoice, PDF, and dashboard flow; duplicate webhooks create no duplicate business records.

### V7 — Reliability and deployed demo

**Outcome:** The deployed fictional-data prototype is repeatable and safe to record.

**Steps:**

1. Complete structured logging, redaction, timeouts, and controlled errors.
2. Add one-command demo reset with explicit environment protection.
3. Deploy application/database and validate environment configuration.
4. Run the full evaluation and production smoke test.
5. Record limitations and operational steps.

**Exit check:** All required scenarios pass; no real data/secrets appear; reset is environment-guarded; the complete happy path succeeds three consecutive times.

### V8 — Publish and validate demand

**Outcome:** The prototype becomes a documented market-validation experiment.

**Steps:**

1. Record a polished 30–60 second demonstration.
2. Record a deeper YouTube architecture/learning walkthrough.
3. Publish tailored X and LinkedIn posts.
4. Use one clear workflow-discovery call to action.
5. Record qualified responses and lessons separately from vanity metrics.

**Exit check:** Content is published; the repository/version notes reflect actual results and limitations; qualified business responses are recorded. No new software feature is started without discovery evidence.

## 21. Technical definition of done

A software version is complete only when:

- all approved steps are implemented and no future-version scope is included;
- formatting, lint, type-check, applicable unit/integration/UI tests, and build pass;
- migrations and seed/reset behaviour are verified when changed;
- manual checks are completed and recorded;
- security/privacy checks relevant to the version pass;
- the version exit check passes;
- `docs/dev-notes/vN.md` contains actual results, decisions, limitations, and remaining work;
- the PRD/version status is updated accurately;
- Claude stops and waits instead of beginning the next version.

If a required check cannot run, the version remains incomplete and the development note records the blocker.

## 22. Development documentation

The repository should evolve toward:

```text
CLAUDE.md
docs/
  product-prd.md
  architecture.md
  version-log.md
  decisions/
    ADR-0001-*.md
  dev-notes/
    v0.md
    v1.md
    ...
```

`CLAUDE.md` defines permanent implementation behaviour. This PRD defines product scope and acceptance. A dev note records what actually happened in one version. A decision record explains an important architectural choice and its alternatives.

Superseded decisions remain visible in dev notes or decision records. History must not be silently rewritten.

## 23. Market-validation success criteria

The primary validation signal is not likes, impressions, completion of the dashboard, or model sophistication.

Strong signals include:

- a relevant business owner confirms that staff manually re-enter WhatsApp requirements;
- a business asks whether the workflow can connect to its billing/ERP system;
- a business agrees to a discovery call;
- a business offers to test or pay for a narrowly scoped pilot.

If content produces no qualified response, the result means the distribution/message did not validate demand. It does not, by itself, prove that the market does not exist.

## 24. Stop rule

After V8, stop building. Do not add authentication, multi-tenancy, ERP integrations, billing, voice, analytics, or a workflow builder until real customer discovery identifies the next problem and confirms its priority.
