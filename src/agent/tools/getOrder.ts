import { z } from "zod";

import { formatPaiseAsInr } from "@/domain/money";
import { getOrder } from "@/services/orderService";
import { invalidArgumentsError, toToolError } from "./errorMapping";
import type { ToolDefinition, ToolOutput } from "./types";

const inputSchema = z.object({
  order_id: z.string().min(1),
});

async function execute(rawArgs: unknown): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const result = await getOrder(parsed.data.order_id);
  if (!result.ok) {
    return toToolError(result.error);
  }

  const { order, items } = result.value;
  return {
    ok: true,
    data: {
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      items: items.map((item) => ({
        sku: item.skuSnapshot,
        name: item.nameSnapshot,
        quantity: item.quantity,
        unitPriceDisplay: formatPaiseAsInr(item.unitPricePaise),
        lineTotalDisplay: formatPaiseAsInr(item.totalPaise),
      })),
      subtotalDisplay: formatPaiseAsInr(order.subtotalPaise),
      discountDisplay: formatPaiseAsInr(order.discountPaise),
      taxDisplay: formatPaiseAsInr(order.taxPaise),
      totalDisplay: formatPaiseAsInr(order.totalPaise),
      createdAt: order.createdAt,
    },
  };
}

export const getOrderTool: ToolDefinition = {
  name: "get_order",
  description:
    "Look up an existing order by its internal order id (only an id already obtained from a prior tool result in this conversation — never invent one). Returns the order's status, line items, and totals.",
  inputSchema,
  execute,
};
