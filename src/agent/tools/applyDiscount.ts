import { z } from "zod";

import { formatBpsAsPercent } from "@/domain/money";
import { applyDiscount } from "@/services/customerService";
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

  const result = await applyDiscount({
    customerId: parsed.data.customer_id,
    discountBps: parsed.data.discount_bps,
  });

  if (!result.ok) {
    return toToolError(result.error);
  }

  return {
    ok: true,
    data: {
      id: result.value.id,
      name: result.value.name,
      discountDisplay: formatBpsAsPercent(result.value.discountBps),
    },
  };
}

// A real, permanent write that changes future pricing — see ADR-0006 for
// why this tool is directly agent-callable without a deterministic
// (code-level) confirmation gate.
export const applyDiscountTool: ToolDefinition = {
  name: "apply_discount",
  description:
    "Set a customer's discount rate. This is a real, permanent write that changes future pricing for this customer. Only call this after you have already called propose_discount to show the user a preview AND the user has explicitly confirmed in this conversation. Never call this speculatively or without an explicit prior confirmation.",
  inputSchema,
  execute,
};
