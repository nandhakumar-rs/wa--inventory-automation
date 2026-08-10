import { z } from "zod";

import { cancelPendingActionTool } from "./cancelPendingAction";
import { confirmPendingActionTool } from "./confirmPendingAction";
import { estimatePriceTool } from "./estimatePrice";
import { getInvoiceTool } from "./getInvoice";
import { getOrderTool } from "./getOrder";
import { getProductTool } from "./getProduct";
import { listProductsTool } from "./listProducts";
import { prepareOrderTool } from "./prepareOrder";
import { proposeCustomerTool } from "./proposeCustomer";
import { proposeDiscountTool } from "./proposeDiscount";
import { proposeInvoiceTool } from "./proposeInvoice";
import { searchCustomerTool } from "./searchCustomer";
import { searchProductTool } from "./searchProduct";
import type { ToolDefinition } from "./types";

// V4: create_customer/apply_discount are no longer directly callable tools —
// confirm_pending_action is now the only path to any of the four writes
// (create_order, generate_invoice, create_customer, apply_discount). See
// ADR-0008, superseding ADR-0006's interim direct-write exception.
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
  proposeDiscountTool,
  proposeInvoiceTool,
  confirmPendingActionTool,
  cancelPendingActionTool,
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
