import { z } from "zod";

import { preparePendingCustomer } from "@/services/pendingActionService";
import { invalidArgumentsError, toToolError } from "./errorMapping";
import type { ToolContext, ToolDefinition, ToolOutput } from "./types";

const inputSchema = z.object({
  name: z.string().min(1),
  phone: z.string().min(1),
  billing_address: z.string().min(1),
});

// V4: persists a create_customer PendingAction alongside the preview — see
// prepareOrder.ts for why the pending action's own id never appears here.
async function execute(
  rawArgs: unknown,
  context: ToolContext,
): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const result = await preparePendingCustomer(context.conversationId, {
    name: parsed.data.name,
    phone: parsed.data.phone,
    billingAddress: parsed.data.billing_address,
  });

  if (!result.ok) {
    return toToolError(result.error);
  }

  return {
    ok: true,
    data: {
      // Preview only — nothing has been written. Stated in the tool result
      // itself because prompt rules alone repeatedly failed to stop the model
      // reporting these as completed (ADR-0012).
      status: "preview_only",
      note: "NOTHING HAS BEEN CREATED YET. This is only a preview. You MUST call confirm_pending_action after the user confirms, and you must not tell the user it was created until that call succeeds.",
      name: result.value.preview.name,
      phone: result.value.preview.phone,
      billingAddress: result.value.preview.billingAddress,
    },
  };
}

export const proposeCustomerTool: ToolDefinition = {
  name: "propose_customer",
  description:
    "Preview a new customer record and store it as this conversation's pending confirmation — validates the name/phone/address and checks whether a customer with this name already exists. Does not create anything yet. Always call this and show the preview to the user, and only call confirm_pending_action after the user explicitly confirms.",
  inputSchema,
  execute,
};
