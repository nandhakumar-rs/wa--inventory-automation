import { z } from "zod";

import { formatPaiseAsInr } from "@/domain/money";
import { getInvoice } from "@/services/invoiceService";
import { invalidArgumentsError, toToolError } from "./errorMapping";
import type { ToolDefinition, ToolOutput } from "./types";

const inputSchema = z.object({
  invoice_id: z.string().min(1),
});

async function execute(rawArgs: unknown): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const result = await getInvoice(parsed.data.invoice_id);
  if (!result.ok) {
    return toToolError(result.error);
  }

  const invoice = result.value;
  return {
    ok: true,
    data: {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      orderId: invoice.orderId,
      customerName: invoice.customerSnapshot.name,
      subtotalDisplay: formatPaiseAsInr(invoice.subtotalPaise),
      taxDisplay: formatPaiseAsInr(invoice.taxPaise),
      totalDisplay: formatPaiseAsInr(invoice.totalPaise),
      createdAt: invoice.createdAt,
      // pdfToken and customerSnapshot.{phone,billingAddress} are
      // deliberately excluded — the token exists only for controlled PDF
      // retrieval (see the invoices_pdf_token_idx route) and must never
      // reach the chat surface.
    },
  };
}

export const getInvoiceTool: ToolDefinition = {
  name: "get_invoice",
  description:
    "Look up an existing invoice by its internal invoice id (only an id already obtained from a prior tool result in this conversation — never invent one). Returns the invoice number, the order it belongs to, and totals.",
  inputSchema,
  execute,
};
