import { z } from "zod";

import { createCustomer } from "@/services/customerService";
import { invalidArgumentsError, toToolError } from "./errorMapping";
import type { ToolDefinition, ToolOutput } from "./types";

const inputSchema = z.object({
  name: z.string().min(1),
  phone: z.string().min(1),
  billing_address: z.string().min(1),
});

async function execute(rawArgs: unknown): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const result = await createCustomer({
    name: parsed.data.name,
    phone: parsed.data.phone,
    billingAddress: parsed.data.billing_address,
  });

  if (!result.ok) {
    return toToolError(result.error);
  }

  return {
    ok: true,
    data: { id: result.value.id, name: result.value.name },
  };
}

// A real, permanent write — see ADR-0006 for why this tool is directly
// agent-callable without a deterministic (code-level) confirmation gate,
// unlike createOrder/createInvoice.
export const createCustomerTool: ToolDefinition = {
  name: "create_customer",
  description:
    "Create a new customer record. This is a real, permanent write. Only call this after you have already called propose_customer to show the user a preview AND the user has explicitly confirmed (e.g. said 'yes' or 'create it') in this conversation. Never call this speculatively or without an explicit prior confirmation.",
  inputSchema,
  execute,
};
