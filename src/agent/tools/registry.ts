import { z } from "zod";

import { applyDiscountTool } from "./applyDiscount";
import { createCustomerTool } from "./createCustomer";
import { estimatePriceTool } from "./estimatePrice";
import { getInvoiceTool } from "./getInvoice";
import { getOrderTool } from "./getOrder";
import { getProductTool } from "./getProduct";
import { listProductsTool } from "./listProducts";
import { prepareOrderTool } from "./prepareOrder";
import { proposeCustomerTool } from "./proposeCustomer";
import { proposeDiscountTool } from "./proposeDiscount";
import { searchCustomerTool } from "./searchCustomer";
import { searchProductTool } from "./searchProduct";
import type { ToolDefinition } from "./types";

export const toolRegistry: ToolDefinition[] = [
  searchCustomerTool,
  searchProductTool,
  listProductsTool,
  getProductTool,
  estimatePriceTool,
  prepareOrderTool,
  getOrderTool,
  getInvoiceTool,
  proposeCustomerTool,
  createCustomerTool,
  proposeDiscountTool,
  applyDiscountTool,
];

// Derives each tool's JSON Schema from the exact same Zod schema used for
// runtime validation (z.toJSONSchema, zod v4 built-in) — one source of
// truth, so the schema shown to the model and the schema enforced at
// execute() time can never drift apart.
export function toOpenAiTools(tools: readonly ToolDefinition[] = toolRegistry) {
  return tools.map((tool) => ({
    type: "function" as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: z.toJSONSchema(tool.inputSchema),
    },
  }));
}
