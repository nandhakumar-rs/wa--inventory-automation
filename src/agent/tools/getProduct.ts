import { z } from "zod";

import {
  formatBpsAsPercent,
  formatPaiseAsInr,
  formatStockDisplay,
} from "@/domain/money";
import { getProduct } from "@/services/productService";
import { invalidArgumentsError, toToolError } from "./errorMapping";
import type { ToolContext, ToolDefinition, ToolOutput } from "./types";

// An id field must be a real id, not a name — see docs/dev-notes/v3.md's
// crash-fix note for why.
const inputSchema = z.object({
  product_id: z.uuid(),
});

async function execute(
  rawArgs: unknown,
  _context: ToolContext,
): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const result = await getProduct(parsed.data.product_id);
  if (!result.ok) {
    return toToolError(result.error);
  }

  const product = result.value;
  return {
    ok: true,
    data: {
      id: product.id,
      sku: product.sku,
      name: product.name,
      unitPriceDisplay: formatPaiseAsInr(product.unitPricePaise),
      taxRateDisplay: formatBpsAsPercent(product.taxRateBps),
      stockDisplay: formatStockDisplay(product.stockQuantity),
      active: product.active,
    },
  };
}

export const getProductTool: ToolDefinition = {
  name: "get_product",
  description:
    "Get full details for one specific product by its internal product id (only an id already obtained from a prior search_product/list_products result in this conversation — never invent one). Returns SKU, name, price, tax rate, stock, and whether it is currently active/orderable. Stock is informational only — never refuse or delay an order because of it.",
  inputSchema,
  execute,
};
