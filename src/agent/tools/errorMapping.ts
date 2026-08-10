import type { z } from "zod";

import type { DomainError } from "@/domain/errors";
import type { ToolOutput } from "./types";

// DomainError.code/.message are already written as safe, stable,
// user-appropriate strings throughout the domain layer. .details is safe
// to relay for these five tools specifically — every current `details`
// payload only ever echoes back an id/value the model itself supplied as
// a tool argument, never internal state the model didn't already have.
export function toToolError(error: DomainError): ToolOutput {
  return {
    ok: false,
    error: {
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    },
  };
}

// A structural summary only (field path + message) — never the raw
// ZodError object, which would expose internal schema shape.
export function invalidArgumentsError(zodError: z.ZodError): ToolOutput {
  return {
    ok: false,
    error: {
      code: "INVALID_TOOL_ARGUMENTS",
      message: "Invalid arguments for this tool.",
      details: {
        issues: zodError.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
    },
  };
}
