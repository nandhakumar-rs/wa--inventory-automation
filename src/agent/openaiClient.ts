import OpenAI from "openai";

import { env } from "@/lib/env/env";

// Per-call budget for a full tool round-trip — bounds worst-case latency for
// an interactive CLI turn. CLAUDE.md: "set reasonable timeouts for external
// requests."
const OPENAI_TIMEOUT_MS = 15_000;

export const openaiClient = new OpenAI({
  apiKey: env.OPENAI_API_KEY,
  timeout: OPENAI_TIMEOUT_MS,
});
