// Provider-agnostic conversation contract — the CLI simulator (V3) and a
// future WhatsApp adapter (V6) both use this same shape; only the
// orchestrator maps to/from a specific LLM provider's message format.
export type MessageRole = "user" | "assistant";
// "system" and "tool" roles are deliberately excluded: the system prompt is
// injected fresh by the orchestrator on every call (never stored), and
// tool-call/tool-result exchanges are ephemeral, rebuilt inside a single
// runTurn() call and never persisted to Session.history.

export type Message = Readonly<{
  role: MessageRole;
  content: string;
  timestamp: string;
}>;

export type Session = Readonly<{
  id: string;
  history: readonly Message[];
  createdAt: string;
}>;
