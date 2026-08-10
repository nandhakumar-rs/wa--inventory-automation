import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { count, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { db } from "@/db/client";
import * as orderRepository from "@/db/repositories/orderRepository";
import { orderItems, orders, products } from "@/db/schema";
import { runSeed } from "@/db/seed/seed";
import { resolveCustomer } from "@/services/customerService";
import { createOrder } from "@/services/orderService";
import { resolveProduct } from "@/services/productService";

let abcInteriorsId: string;
let chairAId: string;
let tableBId: string;

async function rowCounts() {
  const [orderCount] = await db.select({ value: count() }).from(orders);
  const [itemCount] = await db.select({ value: count() }).from(orderItems);
  return { orders: orderCount.value, orderItems: itemCount.value };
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
      "Seed data was not found — cannot run order-creation tests.",
    );
  }
  abcInteriorsId = customerResult.value.id;
  chairAId = chairResult.value.id;
  tableBId = tableResult.value.id;
}, 30_000);

describe("createOrder", () => {
  it("creates an order with correct snapshots and a monotonically increasing order number", async () => {
    const result1 = await createOrder(
      {
        customerId: abcInteriorsId,
        items: [{ productId: chairAId, quantity: 1 }],
      },
      randomUUID(),
    );
    const result2 = await createOrder(
      {
        customerId: abcInteriorsId,
        items: [{ productId: tableBId, quantity: 1 }],
      },
      randomUUID(),
    );

    expect(result1.ok).toBe(true);
    expect(result2.ok).toBe(true);
    if (result1.ok && result2.ok) {
      expect(result1.value.order.orderNumber).toMatch(/^ORD-\d+$/);
      expect(result2.value.order.orderNumber).toMatch(/^ORD-\d+$/);
      const n1 = Number(result1.value.order.orderNumber.replace("ORD-", ""));
      const n2 = Number(result2.value.order.orderNumber.replace("ORD-", ""));
      expect(n2).toBeGreaterThan(n1);

      expect(result1.value.items).toHaveLength(1);
      expect(result1.value.items[0].skuSnapshot).toBe("CHAIR-A");
      expect(result1.value.items[0].productId).toBe(chairAId);
      expect(result1.value.order.customerId).toBe(abcInteriorsId);
    }
  });

  it("returns the identical order on a sequential idempotent retry, creating no new row", async () => {
    const key = randomUUID();
    const input = {
      customerId: abcInteriorsId,
      items: [{ productId: chairAId, quantity: 3 }],
    };

    const first = await createOrder(input, key);
    const retry = await createOrder(input, key);

    expect(first.ok).toBe(true);
    expect(retry.ok).toBe(true);
    if (first.ok && retry.ok) {
      expect(retry.value.order.id).toBe(first.value.order.id);
      expect(retry.value.order.orderNumber).toBe(first.value.order.orderNumber);
      expect(retry.value.order.totalPaise).toBe(first.value.order.totalPaise);
    }

    const [rows] = await db
      .select({ value: count() })
      .from(orders)
      .where(eq(orders.idempotencyKey, key));
    expect(rows.value).toBe(1);
  });

  it("keeps an idempotent retry stable even if the product's price changed since the original call", async () => {
    const key = randomUUID();
    const input = {
      customerId: abcInteriorsId,
      items: [{ productId: chairAId, quantity: 1 }],
    };

    const first = await createOrder(input, key);
    expect(first.ok).toBe(true);

    // Simulate a price change between the original call and the retry.
    await db
      .update(products)
      .set({ unitPricePaise: 999_999 })
      .where(eq(products.id, chairAId));

    const retry = await createOrder(input, key);

    // Restore canonical seed values immediately so later tests/files aren't affected.
    await runSeed();

    expect(retry.ok).toBe(true);
    if (first.ok && retry.ok) {
      expect(retry.value.order.id).toBe(first.value.order.id);
      expect(retry.value.order.totalPaise).toBe(first.value.order.totalPaise);
    }

    const [rows] = await db
      .select({ value: count() })
      .from(orders)
      .where(eq(orders.idempotencyKey, key));
    expect(rows.value).toBe(1);
  });

  it("resolves concurrent calls with the same idempotency key to exactly one order", async () => {
    const key = randomUUID();
    const input = {
      customerId: abcInteriorsId,
      items: [{ productId: chairAId, quantity: 2 }],
    };

    const [r1, r2] = await Promise.all([
      createOrder(input, key),
      createOrder(input, key),
    ]);

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    if (r1.ok && r2.ok) {
      expect(r1.value.order.id).toBe(r2.value.order.id);
      expect(r1.value.order.orderNumber).toBe(r2.value.order.orderNumber);
    }

    const [rows] = await db
      .select({ value: count() })
      .from(orders)
      .where(eq(orders.idempotencyKey, key));
    expect(rows.value).toBe(1);
  });

  it("creates two distinct orders for concurrent calls with different idempotency keys", async () => {
    const keyA = randomUUID();
    const keyB = randomUUID();
    const input = {
      customerId: abcInteriorsId,
      items: [{ productId: tableBId, quantity: 1 }],
    };

    const [rA, rB] = await Promise.all([
      createOrder(input, keyA),
      createOrder(input, keyB),
    ]);

    expect(rA.ok).toBe(true);
    expect(rB.ok).toBe(true);
    if (rA.ok && rB.ok) {
      expect(rA.value.order.id).not.toBe(rB.value.order.id);
      expect(rA.value.order.orderNumber).not.toBe(rB.value.order.orderNumber);
    }
  });

  it("propagates a Step 3 validation error and writes nothing", async () => {
    const before = await rowCounts();

    const result = await createOrder(
      { customerId: abcInteriorsId, items: [] },
      randomUUID(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("EMPTY_ORDER_ITEMS");
    }
    expect(await rowCounts()).toEqual(before);
  });

  it("rolls back the whole transaction, leaving no partial records, when a line item references a nonexistent product", async () => {
    const before = await rowCounts();
    const orderNumber = `ORD-ROLLBACK-${randomUUID()}`;

    await expect(
      db.transaction(async (tx) => {
        // Simulates a product deleted between an earlier preparation and this
        // write — insertOrderWithItems does no validation of its own, so the
        // FK violation on order_items.productId is what forces the rollback.
        await orderRepository.insertOrderWithItems(tx, {
          orderNumber,
          customerId: abcInteriorsId,
          idempotencyKey: randomUUID(),
          subtotalPaise: 100,
          discountPaise: 0,
          taxPaise: 18,
          totalPaise: 118,
          items: [
            {
              productId: randomUUID(),
              skuSnapshot: "GHOST",
              nameSnapshot: "Ghost Product",
              quantity: 1,
              unitPricePaise: 100,
              taxRateBps: 1_800,
              subtotalPaise: 100,
              taxPaise: 18,
              totalPaise: 118,
            },
          ],
        });
      }),
    ).rejects.toThrow();

    expect(await rowCounts()).toEqual(before);

    const [leftoverOrder] = await db
      .select()
      .from(orders)
      .where(eq(orders.orderNumber, orderNumber));
    expect(leftoverOrder).toBeUndefined();
  });
});
