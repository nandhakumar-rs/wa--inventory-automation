import { z } from "zod";

import { formatPaiseAsInr } from "@/domain/money";
import { preparePendingInvoiceForLastOrder } from "@/services/pendingActionService";
import { invalidArgumentsError, toToolError } from "./errorMapping";
import type { ToolContext, ToolDefinition, ToolOutput } from "./types";

// No arguments — resolves the most recently confirmed order in this
// conversation itself (see preparePendingInvoiceForLastOrder), the same
// no-id principle as confirm_pending_action/cancel_pending_action.
const inputSchema = z.object({});

async function execute(
  rawArgs: unknown,
  context: ToolContext,
): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const result = await preparePendingInvoiceForLastOrder(
    context.conversationId,
  );
  if (!result.ok) {
    return toToolError(result.error);
  }

  const { order, customer } = result.value.preview;
  return {
    ok: true,
    data: {
      orderNumber: order.orderNumber,
      customerName: customer.name,
      totalDisplay: formatPaiseAsInr(order.totalPaise),
    },
  };
}

export const proposeInvoiceTool: ToolDefinition = {
  name: "propose_invoice",
  description:
    "Preview generating an invoice for the most recently confirmed order in this conversation, and store it as this conversation's pending confirmation. Does not create the invoice yet. Call this when the user agrees to your offer to generate an invoice after an order was confirmed, or when they separately ask for an invoice for the order just placed in this conversation. Takes no arguments. Then call confirm_pending_action once the user confirms.",
  inputSchema,
  execute,
};
