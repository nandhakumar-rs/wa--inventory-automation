import { z } from "zod";

import {
  formatBpsAsPercent,
  formatPaiseAsInr,
  formatStockDisplay,
} from "@/domain/money";
import { listActiveProducts } from "@/services/productService";
import { invalidArgumentsError } from "./errorMapping";
import type { ToolContext, ToolDefinition, ToolOutput } from "./types";

// No arguments — takes an empty object so OpenAI's function-calling
// contract still has a well-formed (if trivial) schema to advertise.
const inputSchema = z.object({});

async function execute(
  rawArgs: unknown,
  _context: ToolContext,
): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const products = await listActiveProducts();

  return {
    ok: true,
    data: {
      products: products.map((product) => ({
        id: product.id,
        sku: product.sku,
        name: product.name,
        unitPriceDisplay: formatPaiseAsInr(product.unitPricePaise),
        taxRateDisplay: formatBpsAsPercent(product.taxRateBps),
        stockDisplay: formatStockDisplay(product.stockQuantity),
      })),
    },
  };
}

export const listProductsTool: ToolDefinition = {
  name: "list_products",
  description:
    "List every active (orderable) product with its SKU, name, price, tax rate, and stock level. Use this when the user asks what products are available, wants to browse the catalog, or doesn't already know an exact product name to search for. Stock is informational only — never refuse or delay an order because of it.",
  inputSchema,
  execute,
};
