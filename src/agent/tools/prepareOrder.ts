import { z } from "zod";

import { formatPaiseAsInr } from "@/domain/money";
import { preparePendingOrder } from "@/services/pendingActionService";
import { invalidArgumentsError, toToolError } from "./errorMapping";
import type { ToolContext, ToolDefinition, ToolOutput } from "./types";

// snake_case, matching PRD §14's literal tool signature — a deliberate,
// minimal translation layer in front of orderService's existing camelCase
// prepareOrderInputSchema (V1), not a rename of that schema. Deliberately
// as permissive as prepareOrderInputSchema itself (no items.min(1), no
// quantity positivity/integer check) — EMPTY_ORDER_ITEMS and
// INVALID_QUANTITY are business rules orderService already owns; enforcing
// them again here would duplicate domain logic and make those two error
// codes unreachable through this tool.
// customer_id/product_id must be real ids, not names — see
// docs/dev-notes/v3.md's crash-fix note for why.
const inputSchema = z.object({
  customer_id: z.uuid(),
  items: z.array(
    z.object({
      product_id: z.uuid(),
      quantity: z.number(),
    }),
  ),
});

// V4: in addition to computing the preview, this now persists a
// create_order PendingAction bound to the current conversation — the thing
// a later confirm_pending_action/cancel_pending_action call acts on. The
// pending action's own id is never included in the tool output (it's an
// internal id, per rule 7) — confirm/cancel resolve it server-side from the
// conversation, never from something the model has to remember or pass back.
async function execute(
  rawArgs: unknown,
  context: ToolContext,
): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const result = await preparePendingOrder(context.conversationId, {
    customerId: parsed.data.customer_id,
    items: parsed.data.items.map((item) => ({
      productId: item.product_id,
      quantity: item.quantity,
    })),
  });

  if (!result.ok) {
    return toToolError(result.error);
  }

  const preview = result.value.preview;
  return {
    ok: true,
    data: {
      customer: {
        id: preview.customer.id,
        name: preview.customer.name,
      },
      items: preview.items.map((item) => ({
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
      subtotalPaise: preview.subtotalPaise,
      subtotalDisplay: formatPaiseAsInr(preview.subtotalPaise),
      discountPaise: preview.discountPaise,
      discountDisplay: formatPaiseAsInr(preview.discountPaise),
      taxPaise: preview.taxPaise,
      taxDisplay: formatPaiseAsInr(preview.taxPaise),
      totalPaise: preview.totalPaise,
      totalDisplay: formatPaiseAsInr(preview.totalPaise),
    },
  };
}

export const prepareOrderTool: ToolDefinition = {
  name: "prepare_order",
  description:
    "Validate a proposed order (a resolved customer id and a list of resolved product ids with quantities), compute an authoritative price/tax/total preview, and store it as this conversation's pending confirmation. Does not create an order yet — that only happens if the user then confirms and you call confirm_pending_action. Always call this before showing an order summary to the user, and show the totals exactly as returned — never compute or restate them yourself. Calling this again (e.g. after the user changes quantities) replaces what a later confirm would act on.",
  inputSchema,
  execute,
};
