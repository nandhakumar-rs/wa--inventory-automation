import { db } from "@/db/client";
import * as invoiceRepository from "@/db/repositories/invoiceRepository";
import * as orderRepository from "@/db/repositories/orderRepository";
import { err, ok, type Result } from "@/domain/errors";
import { renderInvoicePdf } from "@/domain/invoicePdf";

// Composes the repository lookups + the pure renderer so the route handler
// stays a few lines. Regenerates the PDF on every call rather than storing
// bytes — see ADR-0004.
export async function getInvoicePdfByToken(
  pdfToken: string,
): Promise<Result<Buffer>> {
  const invoice = await invoiceRepository.findByPdfToken(db, pdfToken);
  if (!invoice) {
    // details deliberately omitted — never echo the token itself back.
    return err(
      "INVOICE_NOT_FOUND",
      "No invoice was found for the given token.",
    );
  }

  const items = await orderRepository.findItemsByOrderId(db, invoice.orderId);

  const pdf = await renderInvoicePdf({
    invoiceNumber: invoice.invoiceNumber,
    createdAt: invoice.createdAt,
    customerSnapshot: invoice.customerSnapshot,
    subtotalPaise: invoice.subtotalPaise,
    taxPaise: invoice.taxPaise,
    totalPaise: invoice.totalPaise,
    items: items.map((item) => ({
      nameSnapshot: item.nameSnapshot,
      skuSnapshot: item.skuSnapshot,
      quantity: item.quantity,
      unitPricePaise: item.unitPricePaise,
      taxRateBps: item.taxRateBps,
      subtotalPaise: item.subtotalPaise,
      taxPaise: item.taxPaise,
      totalPaise: item.totalPaise,
    })),
  });

  return ok(pdf);
}
