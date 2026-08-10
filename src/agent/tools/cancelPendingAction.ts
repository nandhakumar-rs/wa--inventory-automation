import { z } from "zod";

import { cancelPendingAction } from "@/services/pendingActionService";
import { invalidArgumentsError, toToolError } from "./errorMapping";
import type { ToolContext, ToolDefinition, ToolOutput } from "./types";

// No arguments — same resolution rule as confirm_pending_action (ADR-0008).
const inputSchema = z.object({});

async function execute(
  rawArgs: unknown,
  context: ToolContext,
): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const result = await cancelPendingAction(context.conversationId);
  if (!result.ok) {
    return toToolError(result.error);
  }

  return { ok: true, data: { cancelled: true } };
}

export const cancelPendingActionTool: ToolDefinition = {
  name: "cancel_pending_action",
  description:
    "Cancel whatever was most recently proposed in this conversation (via prepare_order, propose_customer, or propose_discount) instead of confirming it — nothing is written. Call this when the user declines, says no, or backs out after seeing a preview. Takes no arguments — it always acts on this conversation's most recent pending preview.",
  inputSchema,
  execute,
};
