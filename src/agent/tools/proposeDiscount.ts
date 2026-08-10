import { z } from "zod";

import { formatBpsAsPercent } from "@/domain/money";
import { preparePendingDiscount } from "@/services/pendingActionService";
import { invalidArgumentsError, toToolError } from "./errorMapping";
import type { ToolContext, ToolDefinition, ToolOutput } from "./types";

// customer_id must be a real id, not a name — see docs/dev-notes/v3.md's
// crash-fix note for why.
const inputSchema = z.object({
  customer_id: z.uuid(),
  discount_bps: z.number(),
});

// V4: persists an apply_discount PendingAction alongside the preview — see
// prepareOrder.ts for why the pending action's own id never appears here.
async function execute(
  rawArgs: unknown,
  context: ToolContext,
): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const result = await preparePendingDiscount(context.conversationId, {
    customerId: parsed.data.customer_id,
    discountBps: parsed.data.discount_bps,
  });

  if (!result.ok) {
    return toToolError(result.error);
  }

  return {
    ok: true,
    data: {
      customer: {
        id: result.value.preview.customer.id,
        name: result.value.preview.customer.name,
      },
      discountDisplay: formatBpsAsPercent(result.value.preview.discountBps),
    },
  };
}

export const proposeDiscountTool: ToolDefinition = {
  name: "propose_discount",
  description:
    "Preview setting a customer's discount rate (0-100%, in basis points, e.g. 1000 = 10%) and store it as this conversation's pending confirmation — validates the rate and resolves the customer. Does not change anything yet. Always call this and show the preview, and only call confirm_pending_action after the user explicitly confirms.",
  inputSchema,
  execute,
};
