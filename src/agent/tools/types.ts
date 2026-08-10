import type { z } from "zod";

import type { ErrorCode } from "@/domain/errors";

// A tool-only error code for malformed model arguments — distinct from the
// domain ErrorCode union, since "the model sent invalid JSON" is not a
// business outcome any service ever returns.
export type ToolErrorCode = ErrorCode | "INVALID_TOOL_ARGUMENTS";

export type ToolOutput =
  | { ok: true; data: unknown }
  | {
      ok: false;
      error: {
        code: ToolErrorCode;
        message: string;
        details?: Record<string, unknown>;
      };
    };

// Threaded through by orchestrator.ts's dispatchToolCall — the one piece of
// call-scoped state a tool may need that isn't part of its own model-supplied
// arguments. Added in V4 so confirm_pending_action/cancel_pending_action (and
// prepare_order/propose_customer/propose_discount, which persist a pending
// action) know which conversation they're acting on without the model ever
// having to supply a raw id.
export type ToolContext = {
  conversationId: string;
};

export type ToolDefinition = {
  name: string;
  description: string;
  // Also used to derive the JSON Schema shown to the model (see
  // registry.ts) — one schema drives both runtime validation and the
  // schema advertised to the provider, so they cannot drift apart.
  inputSchema: z.ZodType;
  // Never trusts rawArgs — every implementation re-validates against its
  // own inputSchema before touching any service, regardless of what the
  // caller (orchestrator or a test) already checked. Most tools ignore
  // context; only the ones noted above use it.
  execute: (rawArgs: unknown, context: ToolContext) => Promise<ToolOutput>;
};
