import { describe, expect, it } from "vitest";

import { toOpenAiTools, toolRegistry } from "@/agent/tools/registry";

describe("tool registry", () => {
  it("registers exactly the fourteen tools with unique names", () => {
    const names = toolRegistry.map((tool) => tool.name);
    expect(names).toEqual([
      "search_customer",
      "search_product",
      "list_products",
      "get_product",
      "estimate_price",
      "prepare_order",
      "get_order",
      "get_invoice",
      "propose_customer",
      "propose_invoice",
      "find_invoice",
      "send_invoice_pdf",
      "confirm_pending_action",
      "cancel_pending_action",
    ]);
    expect(new Set(names).size).toBe(names.length);
  });

  it("derives a JSON Schema for every tool without throwing", () => {
    const openAiTools = toOpenAiTools();

    expect(openAiTools).toHaveLength(toolRegistry.length);
    for (const tool of openAiTools) {
      expect(tool.type).toBe("function");
      expect(tool.function.name.length).toBeGreaterThan(0);
      expect(tool.function.description.length).toBeGreaterThan(0);
      expect(tool.function.parameters).toBeTypeOf("object");
    }
  });
});
