import { db } from "@/db/client";
import * as invoiceRepository from "@/db/repositories/invoiceRepository";
import * as messageRepository from "@/db/repositories/messageRepository";
import type { Invoice } from "@/db/repositories/invoiceRepository";
import * as orderRepository from "@/db/repositories/orderRepository";
import { err, ok, type Result } from "@/domain/errors";
import { renderInvoicePdf } from "@/domain/invoicePdf";

// Shared by both lookups below so the two entry points cannot drift apart.
// Regenerates the PDF on every call rather than storing bytes — see ADR-0004.
async function renderPdfFor(invoice: Invoice): Promise<Result<Buffer>> {
  const order = await orderRepository.findById(db, invoice.orderId);
  if (!order) {
    // invoices.order_id is a NOT NULL FK, so this is a data-integrity
    // failure rather than a caller-triggerable outcome.
    throw new Error(
      `Data integrity violation: invoice ${invoice.id} references missing order ${invoice.orderId}`,
    );
  }

  const items = await orderRepository.findItemsByOrderId(db, invoice.orderId);
  if (items.length === 0) {
    // A tax invoice with no line items is not a valid document. Refusing
    // here is what stops a blank-table PDF being delivered as if it were
    // legitimate — see ADR-0011.
    return err(
      "INVOICE_HAS_NO_ITEMS",
      "This invoice has no line items and cannot be produced.",
      { invoiceNumber: invoice.invoiceNumber },
    );
  }

  return ok(
    await renderInvoicePdf({
      invoiceNumber: invoice.invoiceNumber,
      orderNumber: order.orderNumber,
      createdAt: invoice.createdAt,
      customerSnapshot: invoice.customerSnapshot,
      subtotalPaise: invoice.subtotalPaise,
      discountPaise: invoice.discountPaise,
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
    }),
  );
}

// Public token route (V2). The token, not the invoice id, is the key — see
// ADR-0004.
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

  return renderPdfFor(invoice);
}

// Metadata-only lookup by invoice number, for showing the user which
// invoice they are about to be sent. Renders nothing and exposes no token.
export async function getInvoiceByNumber(
  invoiceNumber: string,
): Promise<Result<{ invoice: Invoice; orderNumber: string }>> {
  const invoice = await invoiceRepository.findByInvoiceNumber(
    db,
    invoiceNumber.trim().toUpperCase(),
  );
  if (!invoice) {
    return err("INVOICE_NOT_FOUND", "No invoice was found with that number.", {
      invoiceNumber,
    });
  }

  const order = await orderRepository.findById(db, invoice.orderId);
  if (!order) {
    throw new Error(
      `Data integrity violation: invoice ${invoice.id} references missing order ${invoice.orderId}`,
    );
  }

  return ok({ invoice, orderNumber: order.orderNumber });
}

// Lookup by the ORDER's number. Invoice and order numbers come from
// independent sequences, so an invoice number can never be derived from an
// order number — this is the only correct way to answer "the invoice for
// order ORD-1042". Distinguishes "no such order" from "that order has no
// invoice yet", because those need different answers from the agent.
export async function getInvoiceByOrderNumber(
  orderNumber: string,
): Promise<Result<{ invoice: Invoice; orderNumber: string }>> {
  const order = await orderRepository.findByOrderNumber(
    db,
    orderNumber.trim().toUpperCase(),
  );
  if (!order) {
    return err("ORDER_NOT_FOUND", "No order was found with that number.", {
      orderNumber,
    });
  }

  const invoice = await invoiceRepository.findByOrderId(db, order.id);
  if (!invoice) {
    return err(
      "INVOICE_NOT_FOUND",
      `Order ${order.orderNumber} does not have an invoice yet.`,
      { orderNumber: order.orderNumber },
    );
  }

  return ok({ invoice, orderNumber: order.orderNumber });
}

// Lookup by the human-readable number, for re-sending an invoice document on
// request. Returns the invoice alongside the bytes so a caller can name the
// file without a second query. The pdfToken is deliberately NOT part of any
// agent-facing output built from this — see getInvoice/shareInvoicePdf.
export async function getInvoicePdfByNumber(
  invoiceNumber: string,
): Promise<Result<{ invoice: Invoice; pdf: Buffer }>> {
  const invoice = await invoiceRepository.findByInvoiceNumber(
    db,
    invoiceNumber.trim().toUpperCase(),
  );
  if (!invoice) {
    return err("INVOICE_NOT_FOUND", "No invoice was found with that number.", {
      invoiceNumber,
    });
  }

  const pdf = await renderPdfFor(invoice);
  if (!pdf.ok) {
    return pdf;
  }

  return ok({ invoice, pdf: pdf.value });
}

// Deterministic gate on document sending (ADR-0011).
//
// Returns true only if this invoice number already appeared in something the
// assistant said earlier in this conversation — i.e. the user was actually
// shown which invoice it is. A number the model invented or mistyped cannot
// pass, because it was never looked up and therefore never displayed. This
// is enforced here rather than by a prompt rule, since a model failing to
// follow the prompt is exactly what caused the wrong invoice to be sent.
export async function wasInvoiceShownInConversation(
  conversationId: string,
  invoiceNumber: string,
): Promise<boolean> {
  const history = await messageRepository.findByConversationId(
    db,
    conversationId,
  );
  const needle = invoiceNumber.trim().toUpperCase();

  return history.some(
    (message) =>
      message.role === "assistant" &&
      message.content.toUpperCase().includes(needle),
  );
}
