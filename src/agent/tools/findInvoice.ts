import { z } from "zod";

import { formatPaiseAsInr } from "@/domain/money";
import {
  getInvoiceByNumber,
  getInvoiceByOrderNumber,
} from "@/services/invoicePdfService";
import { invalidArgumentsError, toToolError } from "./errorMapping";
import type { ToolContext, ToolDefinition, ToolOutput } from "./types";

// Either identifier the user might have — both are human-readable numbers
// (rule 7 forbids showing raw ids). Exactly one must be supplied: invoice
// and order numbers come from independent sequences, so one can never be
// derived from the other.
const inputSchema = z
  .object({
    invoice_number: z.string().min(1).optional(),
    order_number: z.string().min(1).optional(),
  })
  .refine(
    (value) => Boolean(value.invoice_number) !== Boolean(value.order_number),
    { message: "Supply exactly one of invoice_number or order_number." },
  );

async function execute(
  rawArgs: unknown,
  _context: ToolContext,
): Promise<ToolOutput> {
  const parsed = inputSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return invalidArgumentsError(parsed.error);
  }

  const { invoice_number, order_number } = parsed.data;
  const result = invoice_number
    ? await getInvoiceByNumber(invoice_number)
    : await getInvoiceByOrderNumber(order_number ?? "");

  if (!result.ok) {
    return toToolError(result.error);
  }

  const { invoice, orderNumber } = result.value;
  return {
    ok: true,
    data: {
      invoiceNumber: invoice.invoiceNumber,
      orderNumber,
      customerName: invoice.customerSnapshot.name,
      totalDisplay: formatPaiseAsInr(invoice.totalPaise),
      date: invoice.createdAt.toISOString().slice(0, 10),
      // No pdfToken, no URL — same boundary get_invoice enforces. This tool
      // never sends anything; send_invoice_pdf does, and only after these
      // details have been shown to the user.
    },
  };
}

export const findInvoiceTool: ToolDefinition = {
  name: "find_invoice",
  description:
    "Look up an invoice to see which order and customer it belongs to and its total, before sending it. Supply EITHER invoice_number (e.g. 'INV-1042') if the user gave an invoice number, OR order_number (e.g. 'ORD-1042') if they asked for 'the invoice for order X'. Never convert one into the other — invoice and order numbers are unrelated. This does NOT send anything to the user.",
  inputSchema,
  execute,
};
