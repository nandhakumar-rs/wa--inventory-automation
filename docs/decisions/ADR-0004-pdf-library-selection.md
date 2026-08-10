# ADR-0004: PDF generation library selection

## Status

Accepted — 2026-08-10

## Context

PRD V2 step 3 requires selecting and documenting a PDF dependency ("Server-side PDF generation using a maintained Node-compatible library," PRD §10). No PDF library existed in the project before this version. The design constraint set by ADR-0003 and this version's scope is: invoices are never stored as bytes — every `GET` on a valid `pdfToken` regenerates the PDF on demand from the invoice row plus its order's immutable line-item snapshots. This makes per-request generation cost (cold start, package size, CPU) the dominant factor, not one-time rendering flexibility.

The document itself is simple and fixed in shape: a seller block, a customer block, a short line-item table, and totals — one page, no dynamic branding, no multi-tenant theming (PRD explicitly excludes multi-tenancy).

## Decision

**Use `pdfkit`** (plus `@types/pdfkit` for TypeScript strict-mode compatibility).

Comparison considered:

| | `pdfkit` | `@react-pdf/renderer` | Puppeteer/Playwright + HTML |
| --- | --- | --- | --- |
| Runtime footprint | Node-native, no browser; smallest footprint | Node-native, no browser; bundles a Yoga-based flexbox layout engine — heavier than pdfkit | Bundles/downloads a full Chromium binary (~150–300MB); needs a trimmed serverless build to deploy at all |
| Serverless/cold-start fit | Excellent — negligible cold start | Good — larger cold-start than pdfkit, still no browser spin-up | Poor for "regenerate on every token GET" — a full browser launch per request is the heaviest possible choice here |
| TypeScript/DX | Imperative x/y drawing calls — more manual layout work for the line-item table | JSX component tree, declarative, natural fit for a React/TSX codebase | Full HTML/CSS control, but needs an HTML template render step plus the browser |
| Maturity | Long-established, actively maintained | Actively maintained, widely used for exactly this "invoice as component" case | Both libraries are mature; complexity is in this project's packaging, not the libraries |
| Fit for stateless on-demand regeneration | Very good — cheap to redo per request | Good — still cheap relative to a browser | Most expensive per-request option by far |

`pdfkit` was chosen for the smallest dependency surface (no WASM/Yoga layout engine, no browser binary) and the best cold-start fit for the "regenerate on every request" design, given the invoice layout is simple enough that pdfkit's imperative API is a small, acceptable cost. `@react-pdf/renderer` was a credible alternative (declarative JSX would read more naturally in this TSX codebase) but was not selected. A Puppeteer/Playwright HTML-to-PDF approach was rejected outright — its Chromium dependency is a poor match for a document this simple and a design that regenerates on every request rather than storing bytes once.

## Alternatives considered

- **`@react-pdf/renderer`.** Rejected in favor of `pdfkit` primarily on footprint/cold-start grounds — this is a single fixed-layout document, not a case that benefits enough from JSX composition to justify the heavier dependency, especially with V7's eventual Vercel deploy in view.
- **Puppeteer/Playwright + HTML/CSS.** Rejected — Chromium's package size and per-invocation cost are disproportionate to a simple, static one-page document, and directly conflict with the "regenerate on every token GET, never store bytes" design this version commits to.
- **Storing pre-rendered PDF bytes** (in the `invoices` table or a blob store) instead of regenerating on each request. Rejected as unnecessary infrastructure for this prototype's scale — the invoice's source data (`customerSnapshot`, order line items, totals) is already immutable once created, so regenerating from it is deterministic and cheap; no caching or storage layer is needed.

## Consequences

- `pdfkit`'s imperative API means the line-item table layout is hand-coded (explicit x/y positions), not declarative — acceptable for one fixed template, but would need reconsideration if invoice layouts became more varied in a future version.
- No PDF bytes are ever persisted — a `GET` on a valid token always does real rendering work. Acceptable at this prototype's scale; would need revisiting only if invoice volume or PDF complexity grew significantly (out of scope here).
- `pdfkit` and `@types/pdfkit` are now permanent runtime/dev dependencies, pinned by the lockfile per `CLAUDE.md`.

## Date

2026-08-10
