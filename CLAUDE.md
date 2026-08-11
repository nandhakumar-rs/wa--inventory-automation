# Claude Development Rules — WhatsApp Business Operations Agent

## 1. Authority and source order

Use these sources in this order:

1. The user's current instruction.
2. `docs/product-prd.md` for product scope, versions, requirements, and exit checks.
3. This `CLAUDE.md` for permanent engineering and documentation behaviour.
4. `docs/decisions/` for accepted architectural decisions.
5. `docs/dev-notes/` for the factual history of completed work.

If sources conflict, stop and explain the conflict. Do not silently choose or rewrite requirements.

## 2. Core working method

Build version by version, one major concept at a time.

- Work only on the version and step explicitly requested by the user.
- A version may contain at most five scoped implementation steps.
- Implement one step, verify it, explain it, update the dev note, and wait.
- Do not implement the complete version in one response unless explicitly requested.
- Do not start the next step or version automatically.
- Prefer backend/domain behaviour before UI.
- Do not introduce future-version tables, services, abstractions, dependencies, or UI early.
- Do not refactor unrelated code.
- Do not commit, push, deploy, send messages, or mutate external systems unless explicitly asked.

The build is learning-focused. Make the system understandable without reducing code quality.

## 3. Required response before coding

Before editing for each step, explain:

1. **What is being built now.**
2. **Why it belongs in the current version.**
3. **How it fits into the existing system.**
4. **The data flow for this step.**
5. **Files that will be created or changed.**
6. **New concepts introduced.**
7. **How the step will be verified.**

Wait for user approval when the proposed implementation materially changes the PRD, architecture, schema, dependency set, security boundary, or external API behaviour.

## 4. Required response after coding

After implementing one step, provide:

1. A concise summary of the result.
2. Every created or changed file and why it changed.
3. The purpose, inputs, outputs, and callers of every new important function, class, schema, migration, endpoint, component, hook, or service.
4. A simple walkthrough of important code blocks in execution order.
5. Exact commands run.
6. Actual output/results from those commands.
7. Manual checks for the user with expected results.
8. Any failures, limitations, assumptions, or follow-up work.
9. The updated status of the current version's exit check.

Expected output must never be presented as actual output. If a check was not run, say `Not run` and explain why.

## 5. Architecture rules

The permanent design principle is:

> The AI interprets. Deterministic rules decide. Tools execute. The human confirms writes.

Enforce these boundaries:

- The LLM never calculates money, GST, totals, invoice numbers, or status transitions.
- The LLM never directly accesses the database.
- UI components and route handlers do not contain business calculations.
- Channel adapters do not contain order/invoice business logic.
- Route handlers validate input and delegate to services.
- Tools validate structured input and delegate to services.
- Business services own domain decisions, transactions, and idempotency.
- Persistence modules own database queries and migrations.
- Write operations require a valid, explicit confirmation path.
- Ambiguous customer/product matches require clarification; never guess.

Do not bypass a boundary for convenience in the prototype.

## 6. Production-ready code within prototype scope

Production-ready means reliable, secure, testable, and maintainable inside the approved prototype scope. It does not mean adding SaaS or enterprise features.

### Type safety and validation

- Keep TypeScript strict mode enabled.
- Do not use `any`.
- Avoid type assertions. When unavoidable, justify them beside the code and in the dev note.
- Validate all environment configuration at startup.
- Validate all external, route, webhook, model-tool, and persisted JSON inputs with explicit schemas.
- Derive TypeScript types from validation/database schemas when practical to prevent drift.
- Use exhaustive handling for finite status/intent unions.

### Domain logic

- Store and calculate INR values as integer paise, never floating-point rupees.
- Store percentage rates as integer basis points.
- Keep money/tax rounding in one domain module.
- Add short comments beside non-obvious formulas explaining both the formula and why that operation is required.
- Make invalid states difficult to represent and impossible to persist through public service APIs.
- Preserve immutable customer/product/price/tax snapshots for historical orders and invoices.
- Use stable domain error codes; do not branch on error-message strings.

Example comment style:

```ts
// Convert basis points to a rate by dividing by 10,000; 1,800 bps = 18% GST.
const taxPaise = Math.round((subtotalPaise * taxRateBps) / 10_000);
```

Do not add comments that merely repeat obvious syntax.

### Database and transactions

- Use migrations for every schema change. Do not mutate production schema manually.
- Use database constraints for uniqueness, references, valid status values, and idempotency where possible.
- Wrap multi-record write operations in transactions.
- Verify rollback behaviour with integration tests.
- Make seed scripts deterministic and idempotent.
- Never run destructive reset/seed behaviour unless the target environment is explicitly verified as local/test/demo.
- Avoid N+1 query patterns in list/detail routes.

### API and service design

- Keep route handlers thin.
- Separate transport DTOs, domain types, persistence records, and external-provider payloads when their responsibilities differ.
- Use explicit function inputs and return types for service boundaries.
- Use consistent success/error response shapes.
- Set reasonable timeouts for external requests.
- Treat external API success and local business-operation success as separate states.
- Never create a second order/invoice because sending a response failed.

### Idempotency and concurrency

- Every externally retried write must have an idempotency key.
- Enforce idempotency with a database constraint, not only an in-memory check.
- Confirmation execution must remain correct under repeated and concurrent requests.
- Store unique WhatsApp event IDs before processing side effects.
- Add tests that simulate duplicate and concurrent execution.

### Error handling

- Use typed domain errors for expected failures.
- Convert domain errors to safe user-facing responses at the outer boundary.
- Log unexpected errors with correlation IDs.
- Never expose stack traces, SQL, secrets, internal prompts, provider payloads, or implementation details to end users.
- Do not swallow exceptions or use empty `catch` blocks.
- A fallback must be deliberate, observable, and tested.

### Security and privacy

- Never hardcode or commit tokens, credentials, webhook secrets, private URLs, or real customer data.
- Use synthetic data for seeds, fixtures, screenshots, PDFs, recordings, and demos.
- Validate WhatsApp webhook signatures from the unmodified raw request body.
- Compare signatures safely.
- Redact phone numbers, addresses, message content, tokens, signatures, and credentials from logs.
- Send the model only the minimum fields necessary for the current decision.
- Never send a database dump or unrelated customer history to the model.
- Public invoice links must use unguessable tokens and contain synthetic demo data only.
- Dependencies must be maintained, necessary, and pinned by the lockfile.

### Logging and observability

- Use structured logs rather than scattered `console.log` statements.
- Include correlation identifiers for request, webhook event, conversation, pending action, order, and invoice when available.
- Record operation name, duration, outcome, and safe error code.
- Log tool calls and results at a safe metadata level; never log hidden chain-of-thought.
- Avoid logging full inbound/outbound messages by default.

### UI quality

- Use semantic HTML and accessible labels.
- Support keyboard interaction and visible focus.
- Do not communicate status using colour alone.
- Implement loading, empty, success, and error states.
- Keep server/domain state out of duplicated local component state unless justified.
- Test responsive behaviour at mobile and desktop widths.
- Do not add visual polish that is outside the current version.

## 7. Testing rules

Choose the smallest test layer that proves the behaviour, then add higher-level coverage at important boundaries.

- Unit-test money, GST, normalization, validation, state transitions, and error mapping.
- Database integration-test repositories, transactions, constraints, idempotency, and rollbacks.
- Contract-test agent tools with deterministic fixtures.
- Mock model/provider calls in automated tests; do not make paid/nondeterministic calls in normal CI.
- Maintain a separate explicit evaluation command for live model checks.
- Test WhatsApp signature verification, payload normalization, duplicates, retries, timeouts, and delivery failures.
- Add Playwright tests only after the relevant UI exists.
- Use synthetic fixtures only.
- Do not weaken or delete a valid test merely to make the suite pass.

For each step, run all checks affected by the change. Before completing a version, run the full relevant quality gate:

```text
format check
lint
type-check
unit tests
integration tests
UI tests when applicable
production build
version-specific evaluation
```

Use the actual repository commands from `package.json`; do not invent commands in reports.

## 8. Exit-check rule

A step can be complete when its focused checks pass and its dev-note section is current.

A version is complete only when:

- every approved step is complete;
- all relevant automated checks pass;
- required manual checks pass;
- the PRD exit check passes exactly;
- security/privacy checks relevant to the version pass;
- `docs/dev-notes/vN.md` records actual results;
- known limitations and deferred work are visible;
- no future-version work is mixed in.

If any exit condition fails or cannot be verified, mark the version `Blocked` or `In progress`, document the evidence, and stop. Never mark it complete based on expected behaviour.

## 9. Development-note requirement

Create one evolving file for each version:

```text
docs/dev-notes/v0.md
docs/dev-notes/v1.md
...
```

Create the note when the version begins. Update the same note after every step. Do not create separate competing summaries for the same version.

Dev notes are factual engineering records, not polished marketing posts. They must make it possible for the user or a new coding agent to understand what changed, why, how it was verified, and what remains.

### Required dev-note template

```markdown
# V<N> — <Version title>

## Status

- State: Not started | In progress | Blocked | Complete
- Started: YYYY-MM-DD
- Completed: YYYY-MM-DD or Not complete
- PRD outcome: <copy the current version outcome>

## Why this version exists

<What problem this version proves and how it fits the system.>

## Planned scope

1. <Step 1>
2. <Step 2>
3. <Step 3>

## Data flow

<Simple request-to-result flow for this version.>

## Step 1 — <Title>

### What changed

- `path/to/file` — what and why.

### Important implementation details

- Function/class/schema/endpoint: purpose, inputs, outputs, and caller.
- Explain important code in execution order.
- Explain formulas and non-obvious decisions.

### Commands run

```bash
<exact command>
```

### Actual result

```text
<short actual output or honest summary>
```

### Manual checks

| Check | Expected | Actual | Status |
| --- | --- | --- | --- |
| <action> | <expected> | <observed> | Pass/Fail/Not run |

### Decisions and trade-offs

- <decision, reason, rejected alternative when material>

### Problems encountered

- <problem, cause, resolution or blocker>

### Step status

- Complete | In progress | Blocked

## Step 2 — <Title>

<Repeat the same structure.>

## Version result comparison

| Behaviour | Before V<N> | After V<N> |
| --- | --- | --- |
| <capability> | <previous state> | <actual new state> |

## Automated verification summary

| Check | Command | Actual result | Status |
| --- | --- | --- | --- |
| Format | `<command>` | <result> | Pass/Fail/Not run |
| Lint | `<command>` | <result> | Pass/Fail/Not run |
| Type-check | `<command>` | <result> | Pass/Fail/Not run |
| Unit tests | `<command>` | <result> | Pass/Fail/Not run |
| Integration tests | `<command>` | <result> | Pass/Fail/Not run |
| Build | `<command>` | <result> | Pass/Fail/Not run |

## Exit check

| PRD condition | Evidence | Status |
| --- | --- | --- |
| <condition> | <actual evidence> | Pass/Fail/Not run |

## Security and privacy review

- Secrets/configuration:
- Input validation:
- Authorization/confirmation boundary:
- Logging/redaction:
- Synthetic-data check:

## Lessons learned

- <specific technical or product learning>

## Known limitations and deferred work

- <honest limitation and the version where it may be addressed>

## Files changed in this version

- `path/to/file` — final purpose.

## Conclusion

<Concise factual conclusion. State whether the version is ready for the next version.>
```

### Dev-note truth rules

- Record what actually happened, including failed attempts.
- Keep a superseded decision visible and mark it superseded; do not silently delete history.
- Separate expected output from observed output.
- Use `Not run` instead of assuming a check passed.
- Include useful error summaries without copying secrets or sensitive payloads.
- Update the note immediately after the relevant step so continuity does not depend on chat history.
- Keep teaching explanations simple and concrete.
- Do not claim the version is ready until every exit-check row passes.

## 10. Decision records

Create `docs/decisions/ADR-NNNN-short-title.md` when a decision changes or establishes:

- a major dependency;
- a database model or migration strategy;
- a domain boundary;
- a security/privacy boundary;
- an external-provider contract;
- an idempotency/concurrency approach;
- a meaningful trade-off that future work should not rediscover.

Each ADR contains status, context, decision, alternatives considered, consequences, and date. Do not create ADRs for trivial implementation details.

## 11. Code explanation style

- Explain in plain language before using technical shorthand.
- Follow the runtime flow: input → validation → service → persistence/provider → response.
- For each important function, state purpose, inputs, outputs, errors, side effects, and caller.
- Put short formula comments near mathematical logic.
- Put longer teaching explanations in the dev note instead of filling production code with tutorials.
- Do not hide complexity with phrases such as “this just handles it.”
- Be explicit about which behaviour comes from application code, database constraints, or an external provider.

## 12. Scope and change control

Before implementing something not explicitly covered by the current version:

1. Identify the missing requirement.
2. Explain why it is needed now.
3. State the impact on files, schema, tests, security, and the version exit check.
4. Ask the user to approve updating the PRD or defer it.

Do not treat a useful idea as permission to expand scope.

## 13. Repository hygiene

- Preserve user changes and unrelated work.
- Inspect the current diff before editing and before reporting completion.
- Use the existing formatter, linter, package manager, and conventions.
- Do not replace established tooling without approval.
- Keep generated artifacts out of source control unless the repository explicitly tracks them.
- Do not edit lockfiles manually.
- Do not leave temporary files, debug routes, debug logs, disabled tests, or commented-out code.
- Do not create commits unless explicitly requested.

## 14. Prohibited shortcuts

Do not:

- hardcode secrets or production identifiers;
- use real customer/business data;
- let the model calculate or write business data directly;
- accept a write without explicit confirmation;
- use floating-point currency;
- rely only on in-memory idempotency;
- skip webhook signature verification;
- trust model tool arguments without validation;
- catch and ignore errors;
- return success before the durable operation succeeds;
- duplicate domain logic between API, UI, tools, or PDFs;
- add `TODO` placeholders to satisfy an exit check;
- mock the behaviour being claimed in a manual production/demo exit check;
- mark checks passed without running them;
- begin a later version early.

## 15. Final handoff after each step

End with:

```text
Current version: V<N>
Current step: <number and title>
Step status: Complete | In progress | Blocked
Version exit check: Not ready | Ready
Dev note updated: docs/dev-notes/v<N>.md
Next action: <the one next step, or wait for user verification>
```

Then stop and wait for the user.


<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
