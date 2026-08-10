import { z } from "zod";

import { searchCustomers } from "@/services/customerService";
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

  const result = await searchCustomers(parsed.data.query);

  if (result.status === "not_found") {
    return { ok: true, data: { status: "not_found" } };
  }

  // Deterministic reshape to unique/ambiguous — the model never infers
  // ambiguity from an array length itself, and candidates are mapped to an
  // explicit allowlist, never a raw DB row (excludes phone/billingAddress).
  if (result.candidates.length === 1) {
    const [customer] = result.candidates;
    return {
      ok: true,
      data: {
        status: "unique",
        customer: { id: customer.id, name: customer.name },
      },
    };
  }

  return {
    ok: true,
    data: {
      status: "ambiguous",
      candidates: result.candidates.map((customer) => ({
        id: customer.id,
        name: customer.name,
      })),
    },
  };
}

export const searchCustomerTool: ToolDefinition = {
  name: "search_customer",
  description:
    "Search for a customer by exact or partial name. Returns a unique match, an ambiguous list of candidates to disambiguate, or not_found. Never guess between multiple candidates — always ask the user to clarify which one they mean.",
  inputSchema,
  execute,
};
