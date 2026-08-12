import { z } from "zod";

import { formatPaiseAsInr } from "@/domain/money";
import {
  getInvoicePdfByNumber,
  wasInvoiceShownInConversation,
} from "@/services/invoicePdfService";
import { invalidArgumentsError, toToolError } from "./errorMapping";
import type { ToolContext, ToolDefinition, ToolOutput } from "./types";

const inputSchema = z.object({
  invoice_number: z.string().min(1),
});

async function execute(
  rawArgs: unknown,
  context: ToolContext,
): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const invoiceNumber = parsed.data.invoice_number;

  // Deterministic gate (ADR-0011): the document may only be sent for an
  // invoice whose number the user has already been shown in this
  // conversation. A fabricated or mistyped number therefore cannot deliver
  // an unrelated customer's invoice, regardless of what the model believes.
  const wasShown = await wasInvoiceShownInConversation(
    context.conversationId,
    invoiceNumber,
  );
  if (!wasShown) {
    return {
      ok: false,
      error: {
        code: "INVOICE_NOT_FOUND",
        message:
          "That invoice has not been shown in this conversation yet. Look it up with find_invoice first and confirm the details with the user before sending.",
      },
    };
  }

  // Rendering here means an invoice that cannot be produced (e.g. one with
  // no line items) fails as a tool error the model can explain, rather than
  // silently going missing during delivery.
  const result = await getInvoicePdfByNumber(invoiceNumber);
  if (!result.ok) {
    return toToolError(result.error);
  }

  const { invoice } = result.value;
  return {
    ok: true,
    data: {
      invoiceNumber: invoice.invoiceNumber,
      customerName: invoice.customerSnapshot.name,
      totalDisplay: formatPaiseAsInr(invoice.totalPaise),
      // The channel adapter re-resolves and delivers the document itself, so
      // no token or URL is exposed here.
      delivery: "The invoice document is being sent to the user separately.",
    },
  };
}

export const sendInvoicePdfTool: ToolDefinition = {
  name: "send_invoice_pdf",
  description:
    "Send an invoice to the user as a PDF document, by its invoice number. Only call this after find_invoice has shown the invoice's order, customer and total AND the user has confirmed it is the right one — it will refuse otherwise. The document is delivered automatically; do not describe, attach, or link it yourself, and never claim you cannot provide a PDF.",
  inputSchema,
  execute,
};
