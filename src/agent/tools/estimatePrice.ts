import { z } from "zod";

import { formatPaiseAsInr } from "@/domain/money";
import { estimatePrice } from "@/services/orderService";
import { invalidArgumentsError, toToolError } from "./errorMapping";
import type { ToolContext, ToolDefinition, ToolOutput } from "./types";

// customer_id is optional — an estimate can be produced before any customer
// is identified. As permissive as orderService's own estimatePriceInputSchema
// on items (no min(1), plain quantity) for the same reason prepareOrder's
// tool schema is: EMPTY_ORDER_ITEMS/INVALID_QUANTITY are business rules the
// service already owns.
// customer_id/product_id must be real ids, not names — see
// docs/dev-notes/v3.md's crash-fix note for why.
// discount_bps is a plain, optional, freely re-suppliable input — not tied
// to any customer. See ADR-0009 (superseding ADR-0007's per-customer
// discount).
const inputSchema = z.object({
  customer_id: z.uuid().optional(),
  items: z.array(
    z.object({
      product_id: z.uuid(),
      quantity: z.number(),
    }),
  ),
  discount_bps: z.number().optional(),
});

async function execute(
  rawArgs: unknown,
  _context: ToolContext,
): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const result = await estimatePrice({
    customerId: parsed.data.customer_id,
    items: parsed.data.items.map((item) => ({
      productId: item.product_id,
      quantity: item.quantity,
    })),
    discountBps: parsed.data.discount_bps,
  });

  if (!result.ok) {
    return toToolError(result.error);
  }

  return {
    ok: true,
    data: {
      customer: result.value.customer
        ? { id: result.value.customer.id, name: result.value.customer.name }
        : null,
      items: result.value.items.map((item) => ({
        productId: item.productId,
        sku: item.skuSnapshot,
        name: item.nameSnapshot,
        quantity: item.quantity,
        unitPriceDisplay: formatPaiseAsInr(item.unitPricePaise),
        lineTotalDisplay: formatPaiseAsInr(item.totalPaise),
      })),
      subtotalDisplay: formatPaiseAsInr(result.value.subtotalPaise),
      discountDisplay: formatPaiseAsInr(result.value.discountPaise),
      taxDisplay: formatPaiseAsInr(result.value.taxPaise),
      totalDisplay: formatPaiseAsInr(result.value.totalPaise),
    },
  };
}

export const estimatePriceTool: ToolDefinition = {
  name: "estimate_price",
  description:
    "Compute a rough price estimate for a list of products and quantities — does not require a known customer and does not create anything. Use this when someone just wants to know roughly how much something would cost before deciding to place a real order. discount_bps (0-10,000, e.g. 1000 = 10%) is a plain, optional discount to apply — not tied to any customer, freely settable/changeable/removable on every call while still at the estimate stage. This is NOT a substitute for prepare_order: once a customer is identified and the order is being finalized, call prepare_order for the authoritative preview.",
  inputSchema,
  execute,
};
