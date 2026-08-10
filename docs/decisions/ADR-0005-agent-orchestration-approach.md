# ADR-0005: Agent orchestration approach

## Status

Accepted — 2026-08-10

## Context

PRD V3 requires an LLM tool-calling orchestrator (§9 "Agent orchestrator," §10 "OpenAI API with tool calling," §14's five read/preparation tool contracts) that must never import the database client, never calculate money, and must be fully auditable regarding exactly what data reaches the model (§15's behavioral requirements; `CLAUDE.md`'s "only the minimum data required for the current model call is shared with the model"). This is the first version of the project to call an external LLM provider at all.

Two framework-shaped questions came up during planning, discussed directly with the user before implementation began: whether to use an agent framework (LangChain was the specific alternative considered), and whether to use a provider-abstraction library (litellm was the specific alternative considered) for future model-swapping flexibility.

## Decision

**1. Direct `openai` npm SDK (v7), hand-rolled tool-calling loop — no agent framework.**

The V3 orchestration loop is small and fixed: call the model with a static tool registry → on a `tool_calls` response, validate and dispatch each call to a matching adapter → feed the JSON result back → repeat (bounded) until a content-only reply. This is directly implementable as plain code (`src/agent/orchestrator.ts`, `runTurn()`), and a framework's implicit context/memory/chain management would reduce exact control over what reaches the model — the opposite of what this project's core principle ("the AI interprets, deterministic code decides") requires. Reasoning given directly to the user during a prior conversation turn, reflected here for the permanent record.

**2. No provider-abstraction library (litellm or similar) — use the `openai` SDK directly.**

Provider-swapping flexibility is not a current requirement (PRD §10 specifies "OpenAI API" outright). If it becomes a real need later, the `openai` SDK's own `baseURL` override already covers most OpenAI-compatible providers, or the Vercel AI Gateway if this project is ever deployed on Vercel — neither requires standing up a separate proxy service today. Reasoning also already given directly to the user.

**3. Chat Completions API (`openai.chat.completions.create` with `tools`/`tool_choice`), not the Responses API.**

Simpler, more universally documented, and sufficient for a loop that rebuilds its full message array on every call rather than relying on server-side conversation state (V3 keeps state in-process in a `Session` object regardless — see decision 5).

**4. `z.toJSONSchema()` (Zod v4 built-in) is the single source of truth for every tool's JSON Schema.**

Confirmed present in the installed `zod@4.4.3`. Each tool module (`src/agent/tools/*.ts`) exports one `inputSchema` used both to validate `execute()`'s raw arguments and, via `registry.ts`'s `toOpenAiTools()`, to generate the `parameters` field shown to the model. This avoids maintaining a second hand-written JSON Schema per tool (which could silently drift from the runtime validator) and avoids adding a `zod-to-json-schema`-style dependency that Zod v4 makes unnecessary.

**5. Conversation state is in-memory only for V3.**

A plain `Session` (`src/agent/types.ts`) is passed into and returned from `runTurn()`, held by whichever process calls it (the CLI simulator in Step 4). It is explicitly **not** backed by new `conversations`/`messages` database tables — PRD's own V4 step 1 is "Add Conversation, Message, and PendingAction persistence," so building that now would pull V4 scope forward. Within `Session.history`, only human-readable user/assistant text is retained; tool-call/tool-result exchanges live only inside one `runTurn()` invocation's local `workingMessages` array and are discarded once that turn's reply is produced — the concrete mechanism behind PRD §11's "message content retention must be minimized and easy to reset."

**6. New runtime dependency: `openai` (official SDK), pinned by the lockfile.**

## Alternatives considered

- **LangChain / LangGraph** — rejected for the auditability/abstraction tradeoff described in decision 1.
- **litellm** — rejected as unnecessary now (YAGNI) and, being primarily a Python library, would require running its separate proxy server as new infrastructure for a "just in case" need; see decision 2.
- **OpenAI Responses API** — rejected for now; would only offer a benefit if server-side conversation state became valuable, which it is not while `Session` is in-memory and process-scoped.
- **A second hand-written JSON Schema per tool, or the `zod-to-json-schema` package** — rejected; Zod v4's native `z.toJSONSchema()` already solves this with zero extra dependencies and zero drift risk.
- **Building `conversations`/`messages` persistence now** — rejected; explicitly V4-scoped by the PRD's own version plan.

## Consequences

- Orchestrator code is more verbose than a framework would produce (manual message-array bookkeeping, explicit tool dispatch), but every prompt, tool call, and tool result is plain, inspectable, unit-testable code — `tests/unit/orchestrator.test.ts` exercises the full dispatch loop with a fake client and zero API cost, per `CLAUDE.md`'s "mock model/provider calls in automated tests."
- Session state does not survive process exit in V3 — a known, documented limitation until V4's real persistence.
- `MAX_TOOL_ITERATIONS = 6` and a 15s per-call timeout (`src/agent/openaiClient.ts`) are invented safety constants, not PRD-specified — they bound worst-case latency/cost per turn and prevent a runaway loop; exceeding either produces a fixed, safe fallback reply and a structured `MODEL_UNAVAILABLE`-coded log line, never leaking provider error text to the user.
- `OPENAI_API_KEY`/`OPENAI_MODEL` join `src/lib/env/env.ts`'s existing single-schema validation, both required with no hardcoded model default (PRD: "model selected through environment configuration").
- If provider-swapping ever becomes a real requirement, the narrowest change is pointing the `openai` SDK's `baseURL` at a compatible endpoint — no code in `src/agent/` besides `openaiClient.ts` would need to change, since `orchestrator.ts` only depends on the narrow `ChatCompletionsClient` interface, not the concrete `OpenAI` class.

## Date

2026-08-10
