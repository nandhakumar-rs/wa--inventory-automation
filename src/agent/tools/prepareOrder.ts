import { z } from "zod";

import { formatPaiseAsInr } from "@/domain/money";
import { prepareOrder } from "@/services/orderService";
import { invalidArgumentsError, toToolError } from "./errorMapping";
import type { ToolDefinition, ToolOutput } from "./types";

// snake_case, matching PRD §14's literal tool signature — a deliberate,
// minimal translation layer in front of orderService's existing camelCase
// prepareOrderInputSchema (V1), not a rename of that schema. Deliberately
// as permissive as prepareOrderInputSchema itself (no items.min(1), no
// quantity positivity/integer check) — EMPTY_ORDER_ITEMS and
// INVALID_QUANTITY are business rules orderService already owns; enforcing
// them again here would duplicate domain logic and make those two error
// codes unreachable through this tool.
const inputSchema = z.object({
  customer_id: z.string().min(1),
  items: z.array(
    z.object({
      product_id: z.string().min(1),
      quantity: z.number(),
    }),
  ),
});

async function execute(rawArgs: unknown): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const result = await prepareOrder({
    customerId: parsed.data.customer_id,
    items: parsed.data.items.map((item) => ({
      productId: item.product_id,
      quantity: item.quantity,
    })),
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
      items: result.value.items.map((item) => ({
        productId: item.productId,
        sku: item.skuSnapshot,
        name: item.nameSnapshot,
        quantity: item.quantity,
        unitPricePaise: item.unitPricePaise,
        unitPriceDisplay: formatPaiseAsInr(item.unitPricePaise),
        lineSubtotalPaise: item.subtotalPaise,
        lineSubtotalDisplay: formatPaiseAsInr(item.subtotalPaise),
        lineDiscountPaise: item.discountPaise,
        lineDiscountDisplay: formatPaiseAsInr(item.discountPaise),
        lineTaxPaise: item.taxPaise,
        lineTaxDisplay: formatPaiseAsInr(item.taxPaise),
        lineTotalPaise: item.totalPaise,
        lineTotalDisplay: formatPaiseAsInr(item.totalPaise),
      })),
      subtotalPaise: result.value.subtotalPaise,
      subtotalDisplay: formatPaiseAsInr(result.value.subtotalPaise),
      discountPaise: result.value.discountPaise,
      discountDisplay: formatPaiseAsInr(result.value.discountPaise),
      taxPaise: result.value.taxPaise,
      taxDisplay: formatPaiseAsInr(result.value.taxPaise),
      totalPaise: result.value.totalPaise,
      totalDisplay: formatPaiseAsInr(result.value.totalPaise),
    },
  };
}

export const prepareOrderTool: ToolDefinition = {
  name: "prepare_order",
  description:
    "Validate a proposed order (a resolved customer id and a list of resolved product ids with quantities) and compute an authoritative price, tax, and total preview. Does not create an order. Always call this before showing an order summary to the user, and show the totals exactly as returned — never compute or restate them yourself.",
  inputSchema,
  execute,
};
