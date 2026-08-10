import { z } from "zod";

import {
  formatBpsAsPercent,
  formatPaiseAsInr,
  formatStockDisplay,
} from "@/domain/money";
import { searchProducts } from "@/services/productService";
import { invalidArgumentsError } from "./errorMapping";
import type { ToolContext, ToolDefinition, ToolOutput } from "./types";

const inputSchema = z.object({
  query: z.string().min(1),
});

async function execute(
  rawArgs: unknown,
  _context: ToolContext,
): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const result = await searchProducts(parsed.data.query);

  if (result.status === "not_found") {
    return { ok: true, data: { status: "not_found" } };
  }

  if (result.candidates.length === 1) {
    const [product] = result.candidates;
    return {
      ok: true,
      data: {
        status: "unique",
        product: {
          id: product.id,
          sku: product.sku,
          name: product.name,
          unitPriceDisplay: formatPaiseAsInr(product.unitPricePaise),
          taxRateDisplay: formatBpsAsPercent(product.taxRateBps),
          stockDisplay: formatStockDisplay(product.stockQuantity),
        },
      },
    };
  }

  return {
    ok: true,
    data: {
      status: "ambiguous",
      candidates: result.candidates.map((product) => ({
        id: product.id,
        sku: product.sku,
        name: product.name,
      })),
    },
  };
}

export const searchProductTool: ToolDefinition = {
  name: "search_product",
  description:
    "Search for an active product by SKU or name. Returns a unique match with its authoritative price and tax rate, an ambiguous list of candidates to disambiguate, or not_found. Never guess between multiple candidates.",
  inputSchema,
  execute,
};
