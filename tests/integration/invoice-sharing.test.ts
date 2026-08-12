import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { findInvoiceTool } from "@/agent/tools/findInvoice";
import { proposeInvoiceTool } from "@/agent/tools/proposeInvoice";
import { confirmPendingAction } from "@/services/pendingActionService";
import { sendInvoicePdfTool } from "@/agent/tools/sendInvoicePdf";
import { db } from "@/db/client";
import { orders } from "@/db/schema";
import * as conversationRepository from "@/db/repositories/conversationRepository";
import * as messageRepository from "@/db/repositories/messageRepository";
import { runSeed } from "@/db/seed/seed";
import { resolveCustomer } from "@/services/customerService";
import { createInvoice } from "@/services/invoiceService";
import { createOrder } from "@/services/orderService";
import { resolveProduct } from "@/services/productService";
import * as invoiceRepository from "@/db/repositories/invoiceRepository";
import { getInvoicePdfByNumber } from "@/services/invoicePdfService";

let invoiceNumber: string;
let orderNumber: string;

beforeAll(async () => {
  execSync("npm run db:migrate", { stdio: "inherit" });
  await runSeed();

  const customer = await resolveCustomer("ABC Interiors");
  const product = await resolveProduct("CHAIR-A");
  if (!customer.ok || !product.ok) throw new Error("seed data missing");

  const order = await createOrder(
    {
      customerId: customer.value.id,
      items: [{ productId: product.value.id, quantity: 2 }],
    },
    randomUUID(),
  );
  if (!order.ok) throw new Error("order fixture failed");

  const invoice = await createInvoice(order.value.order.id);
  if (!invoice.ok) throw new Error("invoice fixture failed");
  invoiceNumber = invoice.value.invoiceNumber;
  orderNumber = order.value.order.orderNumber;
}, 30_000);

async function conversationWithAssistantText(text: string): Promise<string> {
  const conversation = await conversationRepository.insert(db);
  await messageRepository.insert(db, {
    conversationId: conversation.id,
    role: "assistant",
    content: text,
  });
  return conversation.id;
}

describe("find_invoice", () => {
  it("returns identifying details without exposing the pdf token or a URL", async () => {
    const conversationId = (await conversationRepository.insert(db)).id;

    const output = await findInvoiceTool.execute(
      { invoice_number: invoiceNumber },
      { conversationId },
    );

    expect(output.ok).toBe(true);
    if (!output.ok) return;
    const serialized = JSON.stringify(output.data);
    expect(serialized).toContain(invoiceNumber);
    expect(serialized).toMatch(/ORD-\d+/);
    expect(serialized).toContain("ABC Interiors");
    expect(serialized).not.toContain("pdfToken");
    expect(serialized).not.toContain("http");
  });

  it("finds the invoice for an order number, without deriving one from the other", async () => {
    // The real failure: the user asked for "the invoice for order ORD-2108"
    // and the model invented "INV-2108" by pattern-matching the prefix.
    const conversationId = (await conversationRepository.insert(db)).id;

    const output = await findInvoiceTool.execute(
      { order_number: orderNumber },
      { conversationId },
    );

    expect(output.ok).toBe(true);
    if (!output.ok) return;
    expect(JSON.stringify(output.data)).toContain(invoiceNumber);
    // Proves the two numbers are genuinely unrelated, not prefix-swapped.
    expect(invoiceNumber.replace("INV-", "")).not.toBe(
      orderNumber.replace("ORD-", ""),
    );
  });

  it("reports that an order has no invoice yet, rather than not found", async () => {
    const conversationId = (await conversationRepository.insert(db)).id;
    const customer = await resolveCustomer("ABC Interiors");
    const product = await resolveProduct("CHAIR-A");
    if (!customer.ok || !product.ok) throw new Error("seed missing");
    const uninvoiced = await createOrder(
      {
        customerId: customer.value.id,
        items: [{ productId: product.value.id, quantity: 1 }],
      },
      randomUUID(),
    );
    if (!uninvoiced.ok) throw new Error("order fixture failed");

    const output = await findInvoiceTool.execute(
      { order_number: uninvoiced.value.order.orderNumber },
      { conversationId },
    );

    expect(output.ok).toBe(false);
    if (output.ok) return;
    expect(output.error.message).toContain("does not have an invoice yet");
  });

  it("rejects being given both an invoice number and an order number", async () => {
    const conversationId = (await conversationRepository.insert(db)).id;

    const output = await findInvoiceTool.execute(
      { invoice_number: invoiceNumber, order_number: orderNumber },
      { conversationId },
    );

    expect(output.ok).toBe(false);
  });

  it("returns a clean error for an unknown invoice number", async () => {
    const conversationId = (await conversationRepository.insert(db)).id;

    const output = await findInvoiceTool.execute(
      { invoice_number: "INV-000000" },
      { conversationId },
    );

    expect(output.ok).toBe(false);
    if (output.ok) return;
    expect(output.error.code).toBe("INVOICE_NOT_FOUND");
  });
});

describe("send_invoice_pdf — deterministic gate", () => {
  it("refuses an invoice that was never shown in this conversation", async () => {
    // The exact failure mode that sent an unrelated customer's invoice: a
    // number the model produced without ever looking it up.
    const conversationId = (await conversationRepository.insert(db)).id;

    const output = await sendInvoicePdfTool.execute(
      { invoice_number: invoiceNumber },
      { conversationId },
    );

    expect(output.ok).toBe(false);
    if (output.ok) return;
    expect(output.error.message).toContain("not been shown");
  });

  it("allows an invoice whose number the assistant already showed", async () => {
    const conversationId = await conversationWithAssistantText(
      `Invoice ${invoiceNumber} is ready for ABC Interiors.`,
    );

    const output = await sendInvoicePdfTool.execute(
      { invoice_number: invoiceNumber },
      { conversationId },
    );

    expect(output.ok).toBe(true);
  });

  it("does not count the user's own message as having been shown", async () => {
    const conversation = await conversationRepository.insert(db);
    await messageRepository.insert(db, {
      conversationId: conversation.id,
      role: "user",
      content: `send me ${invoiceNumber}`,
    });

    const output = await sendInvoicePdfTool.execute(
      { invoice_number: invoiceNumber },
      { conversationId: conversation.id },
    );

    expect(output.ok).toBe(false);
  });
});

describe("invoice rendering — data integrity", () => {
  it("refuses to render an invoice whose order has no line items", async () => {
    // Reproduces the stale V2-era data that produced a blank-table tax
    // invoice: an order row with zero order_items.
    const customer = await resolveCustomer("ABC Interiors");
    if (!customer.ok) throw new Error("seed missing");

    // Digits only: lookup normalizes to upper case, matching real INV-<n> numbers.
    const orphanNumber = `INV-EMPTY-${Date.now()}`;
    await db.transaction(async (tx) => {
      // Inserted directly: insertOrderWithItems correctly refuses an empty
      // item list, so legacy rows like this can only be simulated at the
      // table level.
      const [created] = await tx
        .insert(orders)
        .values({
          orderNumber: `ORD-EMPTY-${Date.now()}`,
          customerId: customer.value.id,
          idempotencyKey: randomUUID(),
          subtotalPaise: 400_000,
          discountPaise: 0,
          taxPaise: 72_000,
          totalPaise: 472_000,
        })
        .returning();

      await invoiceRepository.insertInvoice(tx, {
        invoiceNumber: orphanNumber,
        orderId: created.id,
        customerSnapshot: {
          name: customer.value.name,
          phone: customer.value.phone,
          billingAddress: customer.value.billingAddress,
        },
        subtotalPaise: 400_000,
        discountPaise: 0,
        taxPaise: 72_000,
        totalPaise: 472_000,
        pdfToken: randomUUID(),
      });
    });

    const result = await getInvoicePdfByNumber(orphanNumber);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("INVOICE_HAS_NO_ITEMS");
  });
});

describe("propose_invoice — orders outside this conversation", () => {
  it("generates an invoice for an order confirmed in an earlier conversation", async () => {
    // The reported failure: the agent offered to invoice ORD-2108, then said
    // it could not because that order was not confirmed "in this
    // conversation".
    const customer = await resolveCustomer("ABC Interiors");
    const product = await resolveProduct("CHAIR-A");
    if (!customer.ok || !product.ok) throw new Error("seed missing");

    const older = await createOrder(
      {
        customerId: customer.value.id,
        items: [{ productId: product.value.id, quantity: 3 }],
      },
      randomUUID(),
    );
    if (!older.ok) throw new Error("order fixture failed");

    // A brand-new conversation that knows nothing about that order.
    const conversationId = (await conversationRepository.insert(db)).id;

    const preview = await proposeInvoiceTool.execute(
      { order_number: older.value.order.orderNumber },
      { conversationId },
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(JSON.stringify(preview.data)).toContain(
      older.value.order.orderNumber,
    );

    // Still gated by the normal confirmation flow — nothing exists yet.
    const confirmed = await confirmPendingAction(conversationId);
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) return;
    expect(confirmed.value.type).toBe("generate_invoice");
  });

  it("reports a clean error for an order number that does not exist", async () => {
    const conversationId = (await conversationRepository.insert(db)).id;

    const output = await proposeInvoiceTool.execute(
      { order_number: "ORD-000000" },
      { conversationId },
    );

    expect(output.ok).toBe(false);
    if (output.ok) return;
    expect(output.error.code).toBe("ORDER_NOT_FOUND");
  });
});
