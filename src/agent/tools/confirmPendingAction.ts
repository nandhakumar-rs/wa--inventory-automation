import { z } from "zod";

import { formatPaiseAsInr } from "@/domain/money";
import { confirmPendingAction } from "@/services/pendingActionService";
import { invalidArgumentsError, toToolError } from "./errorMapping";
import type { ToolContext, ToolDefinition, ToolOutput } from "./types";

// No arguments — see ADR-0008. Which pending action this acts on is
// resolved server-side from context.conversationId (the most recently
// proposed one for this conversation), never from an id the model supplies.
const inputSchema = z.object({});

async function execute(
  rawArgs: unknown,
  context: ToolContext,
): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const result = await confirmPendingAction(context.conversationId);
  if (!result.ok) {
    return toToolError(result.error);
  }

  switch (result.value.type) {
    case "create_order": {
      const { order } = result.value.result;
      return {
        ok: true,
        data: {
          type: "create_order",
          orderNumber: order.orderNumber,
          totalDisplay: formatPaiseAsInr(order.totalPaise),
        },
      };
    }
    case "generate_invoice": {
      const invoice = result.value.result;
      return {
        ok: true,
        data: {
          type: "generate_invoice",
          invoiceNumber: invoice.invoiceNumber,
          totalDisplay: formatPaiseAsInr(invoice.totalPaise),
        },
      };
    }
    case "create_customer": {
      const customer = result.value.result;
      return {
        ok: true,
        data: {
          type: "create_customer",
          name: customer.name,
          // In-band restatement of system-prompt rules 6/14, at the exact
          // point the model has previously conflated this write with an
          // order: creating a customer never also places their order.
          note: "Only this customer record was created. No order and no invoice exist yet. If the user was working toward an order, call prepare_order now to show a separate order preview, which needs its own confirmation.",
        },
      };
    }
  }
}

export const confirmPendingActionTool: ToolDefinition = {
  name: "confirm_pending_action",
  description:
    "Execute the order/invoice/customer-creation that was most recently proposed in this conversation (via prepare_order or propose_customer) — this is the actual write. Call this the moment the user gives a clear affirmative ('yes', 'confirm', 'go ahead', etc.) right after you showed a preview. Takes no arguments — it always acts on this conversation's most recent pending preview. If there is nothing pending, it returns an error; do not call it speculatively.",
  inputSchema,
  execute,
};
