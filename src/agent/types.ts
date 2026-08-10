// Provider-agnostic conversation contract — the CLI simulator (V3) and a
// future WhatsApp adapter (V6) both use this same shape; only the
// orchestrator maps to/from a specific LLM provider's message format.
export type MessageRole = "user" | "assistant";
// "system" and "tool" roles are deliberately excluded: the system prompt is
// injected fresh by the orchestrator on every call (never stored), and
// tool-call/tool-result exchanges are ephemeral, rebuilt inside a single
// runTurn() call and never persisted.

export type Message = Readonly<{
  role: MessageRole;
  content: string;
  timestamp: string;
}>;

// V4: history moved from an in-memory Session.history array to the
// `conversations`/`messages` tables (see ADR-0008) — a Session is now just
// which conversation this caller is continuing, or null to let the
// orchestrator start/resolve one. Set back to null (e.g. on the CLI's
// /reset) to force a brand-new conversation on the next turn, on top of the
// automatic 15-minute-idle rollover runTurn already applies.
export type Session = Readonly<{
  conversationId: string | null;
}>;
