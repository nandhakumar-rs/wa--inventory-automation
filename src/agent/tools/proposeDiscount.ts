import { z } from "zod";

import { formatBpsAsPercent } from "@/domain/money";
import { proposeDiscount } from "@/services/customerService";
import { invalidArgumentsError, toToolError } from "./errorMapping";
import type { ToolDefinition, ToolOutput } from "./types";

const inputSchema = z.object({
  customer_id: z.string().min(1),
  discount_bps: z.number(),
});

async function execute(rawArgs: unknown): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const result = await proposeDiscount({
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
        id: result.value.customer.id,
        name: result.value.customer.name,
      },
      discountDisplay: formatBpsAsPercent(result.value.discountBps),
    },
  };
}

export const proposeDiscountTool: ToolDefinition = {
  name: "propose_discount",
  description:
    "Preview setting a customer's discount rate (0-100%, in basis points, e.g. 1000 = 10%) before applying it — validates the rate and resolves the customer. Does not change anything. Always call this and show the preview before calling apply_discount, and only call apply_discount after the user explicitly confirms.",
  inputSchema,
  execute,
};
