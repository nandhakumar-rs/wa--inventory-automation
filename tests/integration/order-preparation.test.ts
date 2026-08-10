import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/db/client";
import { orderItems, orders, products } from "@/db/schema";
import { runSeed } from "@/db/seed/seed";
import { resolveCustomer } from "@/services/customerService";
import { prepareOrder } from "@/services/orderService";
import { resolveProduct } from "@/services/productService";

const INACTIVE_SKU = "INACTIVE-Y";

let abcInteriorsId: string;
let chairAId: string;
let tableBId: string;
let inactiveProductId: string;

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
      "Seed data was not found — cannot run order-preparation tests.",
    );
  }
  abcInteriorsId = customerResult.value.id;
  chairAId = chairResult.value.id;
  tableBId = tableResult.value.id;

  const [inactiveProduct] = await db
    .insert(products)
    .values({
      sku: INACTIVE_SKU,
      name: "Inactive Test Product",
      normalizedName: "inactive test product",
      unitPricePaise: 100_000,
      taxRateBps: 1_800,
      active: false,
    })
    .returning();
  inactiveProductId = inactiveProduct.id;
}, 30_000);

afterAll(async () => {
  await db.delete(products).where(eq(products.sku, INACTIVE_SKU));
});

describe("prepareOrder", () => {
  it("matches the PRD's worked example and writes nothing", async () => {
    const before = await rowCounts();

    const result = await prepareOrder({
      customerId: abcInteriorsId,
      items: [
        { productId: chairAId, quantity: 10 },
        { productId: tableBId, quantity: 2 },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.customer.name).toBe("ABC Interiors");
      expect(result.value.subtotalPaise).toBe(8_400_000);
      expect(result.value.taxPaise).toBe(1_512_000);
      expect(result.value.totalPaise).toBe(9_912_000);
      expect(result.value.items).toHaveLength(2);
      expect(result.value.items[0].skuSnapshot).toBe("CHAIR-A");
    }

    expect(await rowCounts()).toEqual(before);
  });

  it("returns CUSTOMER_NOT_FOUND and writes nothing for an unknown customer id", async () => {
    const before = await rowCounts();

    const result = await prepareOrder({
      customerId: randomUUID(),
      items: [{ productId: chairAId, quantity: 1 }],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("CUSTOMER_NOT_FOUND");
    }
    expect(await rowCounts()).toEqual(before);
  });

  it("returns PRODUCT_NOT_FOUND and writes nothing for an unknown product id", async () => {
    const before = await rowCounts();

    const result = await prepareOrder({
      customerId: abcInteriorsId,
      items: [{ productId: randomUUID(), quantity: 1 }],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("PRODUCT_NOT_FOUND");
    }
    expect(await rowCounts()).toEqual(before);
  });

  it("returns PRODUCT_INACTIVE and writes nothing for an inactive product", async () => {
    const before = await rowCounts();

    const result = await prepareOrder({
      customerId: abcInteriorsId,
      items: [{ productId: inactiveProductId, quantity: 1 }],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("PRODUCT_INACTIVE");
    }
    expect(await rowCounts()).toEqual(before);
  });

  it.each([0, -1, 1.5])(
    "returns INVALID_QUANTITY and writes nothing for quantity=%s",
    async (quantity) => {
      const before = await rowCounts();

      const result = await prepareOrder({
        customerId: abcInteriorsId,
        items: [{ productId: chairAId, quantity }],
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("INVALID_QUANTITY");
      }
      expect(await rowCounts()).toEqual(before);
    },
  );

  it("returns DUPLICATE_LINE_ITEM with every quantity seen, and writes nothing", async () => {
    const before = await rowCounts();

    const result = await prepareOrder({
      customerId: abcInteriorsId,
      items: [
        { productId: chairAId, quantity: 10 },
        { productId: chairAId, quantity: 5 },
      ],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("DUPLICATE_LINE_ITEM");
      expect(result.error.details).toEqual({
        productId: chairAId,
        quantities: [10, 5],
      });
    }
    expect(await rowCounts()).toEqual(before);
  });

  it("returns EMPTY_ORDER_ITEMS and writes nothing for a zero-item order", async () => {
    const before = await rowCounts();

    const result = await prepareOrder({
      customerId: abcInteriorsId,
      items: [],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("EMPTY_ORDER_ITEMS");
    }
    expect(await rowCounts()).toEqual(before);
  });
});
