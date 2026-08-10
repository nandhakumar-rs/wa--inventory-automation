import { z } from "zod";

import { proposeCustomer } from "@/services/customerService";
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

  const result = await proposeCustomer({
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
      name: result.value.name,
      phone: result.value.phone,
      billingAddress: result.value.billingAddress,
    },
  };
}

export const proposeCustomerTool: ToolDefinition = {
  name: "propose_customer",
  description:
    "Preview a new customer record before creating it — validates the name/phone/address and checks whether a customer with this name already exists. Does not create anything. Always call this and show the preview to the user before calling create_customer, and only call create_customer after the user explicitly confirms.",
  inputSchema,
  execute,
};
