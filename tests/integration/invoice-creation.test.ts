import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { count, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { db } from "@/db/client";
import * as invoiceRepository from "@/db/repositories/invoiceRepository";
import { invoices } from "@/db/schema";
import { runSeed } from "@/db/seed/seed";
import { resolveCustomer } from "@/services/customerService";
import { createInvoice } from "@/services/invoiceService";
import { createOrder } from "@/services/orderService";
import { resolveProduct } from "@/services/productService";

let abcInteriorsId: string;
let chairAId: string;
let tableBId: string;

async function invoiceCount() {
  const [row] = await db.select({ value: count() }).from(invoices);
  return row.value;
}

async function createConfirmedOrder(productId: string, quantity: number) {
  const result = await createOrder(
    { customerId: abcInteriorsId, items: [{ productId, quantity }] },
    randomUUID(),
  );
  if (!result.ok) {
    throw new Error(`Failed to create order fixture: ${result.error.code}`);
  }
  return result.value.order;
}

beforeAll(async () => {
  execSync("npm run db:migrate", { stdio: "inherit" });
  await runSeed();
  await runSeed();

  const customerResult = await resolveCustomer("ABC Interiors");
  const chairResult = await resolveProduct("CHAIR-A");
  const tableResult = await resolveProduct("TABLE-B");
  if (!customerResult.ok || !chairResult.ok || !tableResult.ok) {
    throw new Error(
      "Seed data was not found — cannot run invoice-creation tests.",
    );
  }
  abcInteriorsId = customerResult.value.id;
  chairAId = chairResult.value.id;
  tableBId = tableResult.value.id;
}, 30_000);

describe("createInvoice", () => {
  it("creates an invoice with correct snapshots and a matching total", async () => {
    const order = await createConfirmedOrder(chairAId, 3);

    const result = await createInvoice(order.id);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.invoiceNumber).toMatch(/^INV-\d+$/);
      expect(result.value.orderId).toBe(order.id);
      expect(result.value.subtotalPaise).toBe(order.subtotalPaise);
      expect(result.value.taxPaise).toBe(order.taxPaise);
      expect(result.value.totalPaise).toBe(order.totalPaise);
      expect(result.value.customerSnapshot.name).toBe("ABC Interiors");
      expect(result.value.pdfToken.length).toBeGreaterThan(0);
    }
  });

  it("assigns monotonically increasing invoice numbers across orders", async () => {
    const orderA = await createConfirmedOrder(chairAId, 1);
    const orderB = await createConfirmedOrder(tableBId, 1);

    const resultA = await createInvoice(orderA.id);
    const resultB = await createInvoice(orderB.id);

    expect(resultA.ok).toBe(true);
    expect(resultB.ok).toBe(true);
    if (resultA.ok && resultB.ok) {
      const nA = Number(resultA.value.invoiceNumber.replace("INV-", ""));
      const nB = Number(resultB.value.invoiceNumber.replace("INV-", ""));
      expect(nB).toBeGreaterThan(nA);
    }
  });

  it("returns the identical invoice on a sequential retry, creating no new row", async () => {
    const order = await createConfirmedOrder(chairAId, 2);

    const first = await createInvoice(order.id);
    const retry = await createInvoice(order.id);

    expect(first.ok).toBe(true);
    expect(retry.ok).toBe(true);
    if (first.ok && retry.ok) {
      expect(retry.value.id).toBe(first.value.id);
      expect(retry.value.invoiceNumber).toBe(first.value.invoiceNumber);
      expect(retry.value.pdfToken).toBe(first.value.pdfToken);
    }

    const [rows] = await db
      .select({ value: count() })
      .from(invoices)
      .where(eq(invoices.orderId, order.id));
    expect(rows.value).toBe(1);
  });

  it("resolves concurrent calls for the same order to exactly one invoice", async () => {
    const order = await createConfirmedOrder(chairAId, 1);

    const [r1, r2] = await Promise.all([
      createInvoice(order.id),
      createInvoice(order.id),
    ]);

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    if (r1.ok && r2.ok) {
      expect(r1.value.id).toBe(r2.value.id);
      expect(r1.value.invoiceNumber).toBe(r2.value.invoiceNumber);
    }

    const [rows] = await db
      .select({ value: count() })
      .from(invoices)
      .where(eq(invoices.orderId, order.id));
    expect(rows.value).toBe(1);
  });

  it("refuses to invoice a nonexistent order and writes nothing", async () => {
    const before = await invoiceCount();

    const result = await createInvoice(randomUUID());

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("ORDER_NOT_FOUND");
    }
    expect(await invoiceCount()).toBe(before);
  });

  it("rolls back the whole transaction, leaving no partial records, when insertInvoice hits a bad reference", async () => {
    const before = await invoiceCount();

    await expect(
      db.transaction(async (tx) => {
        // Simulates an order deleted between an earlier check and this
        // write — insertInvoice does no validation of its own, so the FK
        // violation on invoices.orderId is what forces the rollback.
        await invoiceRepository.insertInvoice(tx, {
          invoiceNumber: `INV-ROLLBACK-${randomUUID()}`,
          orderId: randomUUID(),
          customerSnapshot: {
            name: "Ghost Customer",
            phone: "0000000000",
            billingAddress: "Nowhere",
          },
          subtotalPaise: 100,
          discountPaise: 0,
          taxPaise: 18,
          totalPaise: 118,
          pdfToken: randomUUID(),
        });
      }),
    ).rejects.toThrow();

    expect(await invoiceCount()).toBe(before);
  });
});
