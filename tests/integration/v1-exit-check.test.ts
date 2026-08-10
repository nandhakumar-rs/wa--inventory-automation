import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { db } from "@/db/client";
import * as orderRepository from "@/db/repositories/orderRepository";
import { orders } from "@/db/schema";
import { runSeed } from "@/db/seed/seed";
import { resolveCustomer } from "@/services/customerService";
import { createOrder, prepareOrder } from "@/services/orderService";
import { resolveProduct } from "@/services/productService";

// A thin, narrative walkthrough of the PRD V1 exit check's four clauses,
// for direct traceability. Each clause is exercised in depth by a dedicated
// test file elsewhere (order-preparation.test.ts, order-creation.test.ts);
// this file composes the same underlying calls rather than re-deriving them.
let abcInteriorsId: string;
let chairAId: string;
let tableBId: string;

beforeAll(async () => {
  execSync("npm run db:migrate", { stdio: "inherit" });
  await runSeed();

  const customer = await resolveCustomer("ABC Interiors");
  const chair = await resolveProduct("CHAIR-A");
  const table = await resolveProduct("TABLE-B");
  if (!customer.ok || !chair.ok || !table.ok) {
    throw new Error("Seed data was not found — cannot run the V1 exit check.");
  }
  abcInteriorsId = customer.value.id;
  chairAId = chair.value.id;
  tableBId = table.value.id;
}, 30_000);

describe("V1 exit check", () => {
  it("clause 1: valid totals match expected fixtures", async () => {
    const result = await prepareOrder({
      customerId: abcInteriorsId,
      items: [
        { productId: chairAId, quantity: 10 },
        { productId: tableBId, quantity: 2 },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.subtotalPaise).toBe(8_400_000);
      expect(result.value.taxPaise).toBe(1_512_000);
      expect(result.value.totalPaise).toBe(9_912_000);
    }
  });

  it("clause 2: invalid or ambiguous inputs write nothing", async () => {
    const before = await db.select().from(orders);

    const result = await prepareOrder({
      customerId: abcInteriorsId,
      items: [],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("EMPTY_ORDER_ITEMS");
    }
    const after = await db.select().from(orders);
    expect(after).toHaveLength(before.length);
  });

  it("clause 3: a transaction rollback leaves no partial records", async () => {
    const before = await db.select().from(orders);
    const orderNumber = `ORD-EXITCHECK-${randomUUID()}`;

    await expect(
      db.transaction(async (tx) => {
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

    const after = await db.select().from(orders);
    expect(after).toHaveLength(before.length);
    expect(after.some((order) => order.orderNumber === orderNumber)).toBe(
      false,
    );
  });

  it("clause 4: an idempotency retry returns the same operation result", async () => {
    const key = randomUUID();
    const input = {
      customerId: abcInteriorsId,
      items: [{ productId: chairAId, quantity: 1 }],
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
  });
});
