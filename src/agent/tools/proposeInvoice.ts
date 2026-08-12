import { z } from "zod";

import { formatPaiseAsInr } from "@/domain/money";
import {
  preparePendingInvoiceForLastOrder,
  preparePendingInvoiceForOrderNumber,
} from "@/services/pendingActionService";
import { invalidArgumentsError, toToolError } from "./errorMapping";
import type { ToolContext, ToolDefinition, ToolOutput } from "./types";

// order_number is optional: omitted, this resolves the most recently
// confirmed order in this conversation (the no-id principle shared with
// confirm_pending_action). Supplied, it targets any existing order — needed
// for an order confirmed in an earlier conversation, which is otherwise
// unreachable. Never an internal id, only the human-readable number.
const inputSchema = z.object({
  order_number: z.string().min(1).optional(),
});

async function execute(
  rawArgs: unknown,
  context: ToolContext,
): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const result = parsed.data.order_number
    ? await preparePendingInvoiceForOrderNumber(
        context.conversationId,
        parsed.data.order_number,
      )
    : await preparePendingInvoiceForLastOrder(context.conversationId);
  if (!result.ok) {
    return toToolError(result.error);
  }

  const { order, customer } = result.value.preview;
  return {
    ok: true,
    data: {
      // Preview only — nothing has been written. Stated in the tool result
      // itself because prompt rules alone repeatedly failed to stop the model
      // reporting these as completed (ADR-0012).
      status: "preview_only",
      note: "NOTHING HAS BEEN CREATED YET. This is only a preview. You MUST call confirm_pending_action after the user confirms, and you must not tell the user it was created until that call succeeds.",
      orderNumber: order.orderNumber,
      customerName: customer.name,
      totalDisplay: formatPaiseAsInr(order.totalPaise),
    },
  };
}

export const proposeInvoiceTool: ToolDefinition = {
  name: "propose_invoice",
  description:
    "Preview generating an invoice for an order, and store it as this conversation's pending confirmation. Does not create the invoice yet. Omit order_number to use the order most recently confirmed in this conversation; pass order_number (e.g. 'ORD-1042') to generate an invoice for any other existing order, including one from an earlier conversation. Then call confirm_pending_action once the user confirms.",
  inputSchema,
  execute,
};
