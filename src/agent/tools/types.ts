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

export type ToolDefinition = {
  name: string;
  description: string;
  // Also used to derive the JSON Schema shown to the model (see
  // registry.ts) — one schema drives both runtime validation and the
  // schema advertised to the provider, so they cannot drift apart.
  inputSchema: z.ZodType;
  // Never trusts rawArgs — every implementation re-validates against its
  // own inputSchema before touching any service, regardless of what the
  // caller (orchestrator or a test) already checked.
  execute: (rawArgs: unknown) => Promise<ToolOutput>;
};
