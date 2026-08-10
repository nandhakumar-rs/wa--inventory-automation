import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { applyDiscountTool } from "@/agent/tools/applyDiscount";
import { createCustomerTool } from "@/agent/tools/createCustomer";
import { estimatePriceTool } from "@/agent/tools/estimatePrice";
import { getInvoiceTool } from "@/agent/tools/getInvoice";
import { getOrderTool } from "@/agent/tools/getOrder";
import { getProductTool } from "@/agent/tools/getProduct";
import { listProductsTool } from "@/agent/tools/listProducts";
import { prepareOrderTool } from "@/agent/tools/prepareOrder";
import { proposeCustomerTool } from "@/agent/tools/proposeCustomer";
import { proposeDiscountTool } from "@/agent/tools/proposeDiscount";
import { searchCustomerTool } from "@/agent/tools/searchCustomer";
import { searchProductTool } from "@/agent/tools/searchProduct";
import { db } from "@/db/client";
import * as invoiceRepository from "@/db/repositories/invoiceRepository";
import * as orderRepository from "@/db/repositories/orderRepository";
import { customers, products } from "@/db/schema";
import { runSeed } from "@/db/seed/seed";
import { resolveCustomer } from "@/services/customerService";
import { resolveProduct } from "@/services/productService";

const AD_HOC_CUSTOMER_NAME = "Modern Furniture Co";
const AD_HOC_CUSTOMER_NORMALIZED = "modern furniture co";
const AD_HOC_PRODUCT_SKU = "CHAIR-B";
const AD_HOC_PRODUCT_NAME = "Office Chair B";
const INACTIVE_PRODUCT_SKU = "STOOL-X";
const DISCOUNT_CUSTOMER_NAME = "Discount Test Co";
const DISCOUNT_CUSTOMER_NORMALIZED = "discount test co";
const DISCOUNT_TARGET_NAME = "Discount Target Co";
const DISCOUNT_TARGET_NORMALIZED = "discount target co";

let abcInteriorsId: string;
let chairAId: string;
let tableBId: string;
let inactiveProductId: string;
let seededOrderId: string;
let seededOrderNumber: string;
let seededInvoiceId: string;
let discountCustomerId: string;
let discountTargetId: string;

beforeAll(async () => {
  execSync("npm run db:migrate", { stdio: "inherit" });
  await runSeed();
  await runSeed();

  await db.insert(customers).values({
    name: AD_HOC_CUSTOMER_NAME,
    normalizedName: AD_HOC_CUSTOMER_NORMALIZED,
    phone: "+91-90000-00098",
    billingAddress: "2 Test Lane, Testville, TS 000000 (demo)",
  });

  const [discountCustomer] = await db
    .insert(customers)
    .values({
      name: DISCOUNT_CUSTOMER_NAME,
      normalizedName: DISCOUNT_CUSTOMER_NORMALIZED,
      phone: "+91-90000-00097",
      billingAddress: "3 Test Lane, Testville, TS 000000 (demo)",
      discountBps: 1_000, // 10%
    })
    .returning();
  discountCustomerId = discountCustomer.id;

  const [discountTarget] = await db
    .insert(customers)
    .values({
      name: DISCOUNT_TARGET_NAME,
      normalizedName: DISCOUNT_TARGET_NORMALIZED,
      phone: "+91-90000-00096",
      billingAddress: "4 Test Lane, Testville, TS 000000 (demo)",
    })
    .returning();
  discountTargetId = discountTarget.id;

  await db.insert(products).values([
    {
      sku: AD_HOC_PRODUCT_SKU,
      name: AD_HOC_PRODUCT_NAME,
      normalizedName: "office chair b",
      unitPricePaise: 410_000,
      taxRateBps: 1_800,
    },
    {
      sku: INACTIVE_PRODUCT_SKU,
      name: "Discontinued Stool",
      normalizedName: "discontinued stool",
      unitPricePaise: 100_000,
      taxRateBps: 1_800,
      active: false,
    },
  ]);

  const [customerResult, chairResult, tableResult] = await Promise.all([
    resolveCustomer("ABC Interiors"),
    resolveProduct("CHAIR-A"),
    resolveProduct("TABLE-B"),
  ]);
  if (!customerResult.ok || !chairResult.ok || !tableResult.ok) {
    throw new Error("Seed data was not found — cannot run agent-tools tests.");
  }
  abcInteriorsId = customerResult.value.id;
  chairAId = chairResult.value.id;
  tableBId = tableResult.value.id;

  const [inactiveProduct] = await db
    .select()
    .from(products)
    .where(eq(products.sku, INACTIVE_PRODUCT_SKU));
  inactiveProductId = inactiveProduct.id;

  const seededOrder = await db.transaction((tx) =>
    orderRepository.insertOrderWithItems(tx, {
      orderNumber: `ORD-AGENTTOOLS-${randomUUID()}`,
      customerId: abcInteriorsId,
      idempotencyKey: randomUUID(),
      subtotalPaise: 400_000,
      discountPaise: 0,
      taxPaise: 72_000,
      totalPaise: 472_000,
      items: [
        {
          productId: chairAId,
          skuSnapshot: "CHAIR-A",
          nameSnapshot: "Office Chair A",
          quantity: 1,
          unitPricePaise: 400_000,
          taxRateBps: 1_800,
          subtotalPaise: 400_000,
          taxPaise: 72_000,
          totalPaise: 472_000,
        },
      ],
    }),
  );
  seededOrderId = seededOrder.order.id;
  seededOrderNumber = seededOrder.order.orderNumber;

  const seededInvoice = await db.transaction((tx) =>
    invoiceRepository.insertInvoice(tx, {
      invoiceNumber: `INV-AGENTTOOLS-${randomUUID()}`,
      orderId: seededOrderId,
      customerSnapshot: {
        name: "ABC Interiors",
        phone: "+91-90000-00001",
        billingAddress: "12 MG Road, Bengaluru, KA 560001 (demo)",
      },
      subtotalPaise: 400_000,
      taxPaise: 72_000,
      totalPaise: 472_000,
      pdfToken: randomUUID(),
    }),
  );
  seededInvoiceId = seededInvoice.id;
}, 30_000);

afterAll(async () => {
  await db
    .delete(customers)
    .where(eq(customers.normalizedName, AD_HOC_CUSTOMER_NORMALIZED));
  await db
    .delete(customers)
    .where(eq(customers.normalizedName, DISCOUNT_CUSTOMER_NORMALIZED));
  await db
    .delete(customers)
    .where(eq(customers.normalizedName, DISCOUNT_TARGET_NORMALIZED));
  await db.delete(products).where(eq(products.sku, AD_HOC_PRODUCT_SKU));
  await db.delete(products).where(eq(products.sku, INACTIVE_PRODUCT_SKU));
});

describe("search_customer tool", () => {
  it("returns a unique match with no PII beyond id/name", async () => {
    const result = await searchCustomerTool.execute({ query: "ABC Interiors" });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as {
        status: string;
        customer: Record<string, unknown>;
      };
      expect(data.status).toBe("unique");
      expect(data.customer.name).toBe("ABC Interiors");
      expect(Object.keys(data.customer).sort()).toEqual(["id", "name"]);
    }
  });

  it("returns an ambiguous candidate list, each entry limited to id/name", async () => {
    const result = await searchCustomerTool.execute({ query: "modern" });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as {
        status: string;
        candidates: Record<string, unknown>[];
      };
      expect(data.status).toBe("ambiguous");
      expect(data.candidates.map((c) => c.name).sort()).toEqual(
        [AD_HOC_CUSTOMER_NAME, "Modern Spaces"].sort(),
      );
      for (const candidate of data.candidates) {
        expect(Object.keys(candidate).sort()).toEqual(["id", "name"]);
      }
    }
  });

  it("returns not_found for no match", async () => {
    const result = await searchCustomerTool.execute({
      query: "Nonexistent Company Ltd",
    });

    expect(result).toEqual({ ok: true, data: { status: "not_found" } });
  });

  it("returns INVALID_TOOL_ARGUMENTS for a missing query", async () => {
    const result = await searchCustomerTool.execute({});

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
    }
  });
});

describe("search_product tool", () => {
  it("returns a unique match with authoritative display pricing", async () => {
    const result = await searchProductTool.execute({ query: "chair-a" });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as {
        status: string;
        product: Record<string, unknown>;
      };
      expect(data.status).toBe("unique");
      expect(data.product.sku).toBe("CHAIR-A");
      expect(data.product.unitPriceDisplay).toContain("4,000.00");
      expect(data.product.taxRateDisplay).toBe("18%");
      expect(data.product.stockDisplay).toBe("25 in stock");
    }
  });

  it("returns an ambiguous candidate list, each entry limited to id/sku/name", async () => {
    const result = await searchProductTool.execute({ query: "office chair" });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as {
        status: string;
        candidates: Record<string, unknown>[];
      };
      expect(data.status).toBe("ambiguous");
      expect(data.candidates.map((c) => c.sku).sort()).toEqual(
        ["CHAIR-A", AD_HOC_PRODUCT_SKU].sort(),
      );
      for (const candidate of data.candidates) {
        expect(Object.keys(candidate).sort()).toEqual(["id", "name", "sku"]);
      }
    }
  });

  it("returns not_found for an inactive product", async () => {
    const result = await searchProductTool.execute({
      query: INACTIVE_PRODUCT_SKU,
    });

    expect(result).toEqual({ ok: true, data: { status: "not_found" } });
  });

  it("returns INVALID_TOOL_ARGUMENTS for a missing query", async () => {
    const result = await searchProductTool.execute({});

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
    }
  });
});

describe("list_products tool", () => {
  it("lists active products with display pricing, excluding inactive ones", async () => {
    const result = await listProductsTool.execute({});

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as { products: Record<string, unknown>[] };
      const skus = data.products.map((p) => p.sku);

      // Seeded active products are present.
      expect(skus).toEqual(
        expect.arrayContaining(["CHAIR-A", "TABLE-B", "WARDROBE-W12"]),
      );
      // The ad hoc inactive product from this file's beforeAll is not.
      expect(skus).not.toContain(INACTIVE_PRODUCT_SKU);

      const chair = data.products.find((p) => p.sku === "CHAIR-A")!;
      expect(chair.unitPriceDisplay).toContain("4,000.00");
      expect(chair.taxRateDisplay).toBe("18%");
      expect(chair.stockDisplay).toBe("25 in stock");
      expect(Object.keys(chair).sort()).toEqual(
        [
          "id",
          "name",
          "sku",
          "stockDisplay",
          "taxRateDisplay",
          "unitPriceDisplay",
        ].sort(),
      );
    }
  });

  it("takes no arguments and is not affected by unexpected extra fields", async () => {
    const result = await listProductsTool.execute({ unexpected: "field" });

    expect(result.ok).toBe(true);
  });
});

describe("get_product tool", () => {
  it("returns PRODUCT_NOT_FOUND for a nonexistent product id", async () => {
    const result = await getProductTool.execute({ product_id: randomUUID() });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("PRODUCT_NOT_FOUND");
  });

  it("returns full detail for an active product, including stock", async () => {
    const result = await getProductTool.execute({ product_id: chairAId });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as Record<string, unknown>;
      expect(data.sku).toBe("CHAIR-A");
      expect(data.stockDisplay).toBe("25 in stock");
      expect(data.active).toBe(true);
      expect(Object.keys(data).sort()).toEqual(
        [
          "active",
          "id",
          "name",
          "sku",
          "stockDisplay",
          "taxRateDisplay",
          "unitPriceDisplay",
        ].sort(),
      );
    }
  });

  it("returns an inactive product too, with active: false — unlike search", async () => {
    const result = await getProductTool.execute({
      product_id: inactiveProductId,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as Record<string, unknown>;
      expect(data.sku).toBe(INACTIVE_PRODUCT_SKU);
      expect(data.active).toBe(false);
    }
  });

  it("returns INVALID_TOOL_ARGUMENTS for a missing product_id", async () => {
    const result = await getProductTool.execute({});

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });
});

describe("prepare_order tool", () => {
  it("computes the PRD worked-example totals", async () => {
    const result = await prepareOrderTool.execute({
      customer_id: abcInteriorsId,
      items: [
        { product_id: chairAId, quantity: 10 },
        { product_id: tableBId, quantity: 2 },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as {
        subtotalPaise: number;
        taxPaise: number;
        totalPaise: number;
        subtotalDisplay: string;
        totalDisplay: string;
      };
      expect(data.subtotalPaise).toBe(8_400_000);
      expect(data.taxPaise).toBe(1_512_000);
      expect(data.totalPaise).toBe(9_912_000);
      expect(data.subtotalDisplay).toContain("84,000.00");
      expect(data.totalDisplay).toContain("99,120.00");
    }
  });

  it("returns CUSTOMER_NOT_FOUND for an unknown customer id", async () => {
    const result = await prepareOrderTool.execute({
      customer_id: randomUUID(),
      items: [{ product_id: chairAId, quantity: 1 }],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CUSTOMER_NOT_FOUND");
  });

  it("returns PRODUCT_NOT_FOUND for an unknown product id", async () => {
    const result = await prepareOrderTool.execute({
      customer_id: abcInteriorsId,
      items: [{ product_id: randomUUID(), quantity: 1 }],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("PRODUCT_NOT_FOUND");
  });

  it("returns PRODUCT_INACTIVE for an inactive product id", async () => {
    const result = await prepareOrderTool.execute({
      customer_id: abcInteriorsId,
      items: [{ product_id: inactiveProductId, quantity: 1 }],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("PRODUCT_INACTIVE");
  });

  it("returns INVALID_QUANTITY for a non-positive quantity", async () => {
    const result = await prepareOrderTool.execute({
      customer_id: abcInteriorsId,
      items: [{ product_id: chairAId, quantity: 0 }],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_QUANTITY");
  });

  it("returns EMPTY_ORDER_ITEMS for an empty items array", async () => {
    const result = await prepareOrderTool.execute({
      customer_id: abcInteriorsId,
      items: [],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("EMPTY_ORDER_ITEMS");
  });

  it("returns DUPLICATE_LINE_ITEM when the same product appears twice", async () => {
    const result = await prepareOrderTool.execute({
      customer_id: abcInteriorsId,
      items: [
        { product_id: chairAId, quantity: 5 },
        { product_id: chairAId, quantity: 3 },
      ],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("DUPLICATE_LINE_ITEM");
  });

  it("returns INVALID_TOOL_ARGUMENTS for a missing customer_id", async () => {
    const result = await prepareOrderTool.execute({
      items: [{ product_id: chairAId, quantity: 1 }],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });

  it("applies the customer's discount to a real order preview, per ADR-0007", async () => {
    const result = await prepareOrderTool.execute({
      customer_id: discountCustomerId,
      items: [{ product_id: chairAId, quantity: 10 }],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as {
        discountPaise: number;
        discountDisplay: string;
        totalPaise: number;
        totalDisplay: string;
      };
      // subtotal 4,000,000; 10% discount = 400,000; taxable 3,600,000;
      // tax 18% of taxable = 648,000; total = 4,248,000.
      expect(data.discountPaise).toBe(400_000);
      expect(data.discountDisplay).toContain("4,000.00");
      expect(data.totalPaise).toBe(4_248_000);
      expect(data.totalDisplay).toContain("42,480.00");
    }
  });
});

describe("estimate_price tool", () => {
  it("computes a gross estimate with no customer", async () => {
    const result = await estimatePriceTool.execute({
      items: [{ product_id: chairAId, quantity: 10 }],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as {
        customer: unknown;
        subtotalDisplay: string;
        discountDisplay: string;
        totalDisplay: string;
      };
      expect(data.customer).toBeNull();
      expect(data.subtotalDisplay).toContain("40,000.00");
      expect(data.discountDisplay).toContain("0.00");
      expect(data.totalDisplay).toContain("47,200.00");
    }
  });

  it("applies the customer's discount when customer_id is supplied", async () => {
    const result = await estimatePriceTool.execute({
      customer_id: discountCustomerId,
      items: [{ product_id: chairAId, quantity: 10 }],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as {
        customer: { id: string; name: string } | null;
        discountDisplay: string;
        totalDisplay: string;
      };
      expect(data.customer?.name).toBe(DISCOUNT_CUSTOMER_NAME);
      expect(data.discountDisplay).toContain("4,000.00");
      expect(data.totalDisplay).toContain("42,480.00");
    }
  });

  it("returns CUSTOMER_NOT_FOUND for an unknown customer_id", async () => {
    const result = await estimatePriceTool.execute({
      customer_id: randomUUID(),
      items: [{ product_id: chairAId, quantity: 1 }],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CUSTOMER_NOT_FOUND");
  });

  it("returns EMPTY_ORDER_ITEMS for an empty items array", async () => {
    const result = await estimatePriceTool.execute({ items: [] });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("EMPTY_ORDER_ITEMS");
  });

  it("returns INVALID_TOOL_ARGUMENTS for missing items", async () => {
    const result = await estimatePriceTool.execute({});

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });
});

describe("get_order tool", () => {
  it("returns ORDER_NOT_FOUND for a nonexistent order id", async () => {
    const result = await getOrderTool.execute({ order_id: randomUUID() });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("ORDER_NOT_FOUND");
  });

  it("returns order status/items/totals with no internal fields leaked", async () => {
    const result = await getOrderTool.execute({ order_id: seededOrderId });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as Record<string, unknown>;
      expect(data.orderNumber).toBe(seededOrderNumber);
      expect(data.status).toBe("confirmed");
      expect(Array.isArray(data.items)).toBe(true);
      expect(Object.keys(data).sort()).toEqual(
        [
          "createdAt",
          "discountDisplay",
          "items",
          "orderId",
          "orderNumber",
          "status",
          "subtotalDisplay",
          "taxDisplay",
          "totalDisplay",
        ].sort(),
      );
    }
  });

  it("returns INVALID_TOOL_ARGUMENTS for a missing order_id", async () => {
    const result = await getOrderTool.execute({});

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });
});

describe("get_invoice tool", () => {
  it("returns INVOICE_NOT_FOUND for a nonexistent invoice id", async () => {
    const result = await getInvoiceTool.execute({ invoice_id: randomUUID() });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVOICE_NOT_FOUND");
  });

  it("returns invoice details with pdfToken and address/phone excluded", async () => {
    const result = await getInvoiceTool.execute({
      invoice_id: seededInvoiceId,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as Record<string, unknown>;
      expect(data.orderId).toBe(seededOrderId);
      expect(data.customerName).toBe("ABC Interiors");
      expect(data.pdfToken).toBeUndefined();
      expect(Object.keys(data).sort()).toEqual(
        [
          "createdAt",
          "customerName",
          "invoiceId",
          "invoiceNumber",
          "orderId",
          "subtotalDisplay",
          "taxDisplay",
          "totalDisplay",
        ].sort(),
      );
    }
  });

  it("returns INVALID_TOOL_ARGUMENTS for a missing invoice_id", async () => {
    const result = await getInvoiceTool.execute({});

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });
});

describe("propose_customer tool", () => {
  it("previews a genuinely new customer without writing anything", async () => {
    const name = `New Prospect ${randomUUID()}`;

    const result = await proposeCustomerTool.execute({
      name,
      phone: "+91-90000-00077",
      billing_address: "9 New Lane, Testville, TS 000000 (demo)",
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as Record<string, unknown>;
      expect(data.name).toBe(name);
      expect(data.phone).toBe("+91-90000-00077");
    }

    const found = await searchCustomerTool.execute({ query: name });
    expect(found).toEqual({ ok: true, data: { status: "not_found" } });
  });

  it("returns CUSTOMER_ALREADY_EXISTS for an existing customer name", async () => {
    const result = await proposeCustomerTool.execute({
      name: "ABC Interiors",
      phone: "+91-90000-00077",
      billing_address: "9 New Lane, Testville, TS 000000 (demo)",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("CUSTOMER_ALREADY_EXISTS");
      const details = result.error.details as { customerId: string };
      expect(details.customerId).toBe(abcInteriorsId);
    }
  });

  it("returns INVALID_TOOL_ARGUMENTS for a missing phone", async () => {
    const result = await proposeCustomerTool.execute({
      name: "Someone New",
      billing_address: "Somewhere",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });
});

describe("create_customer tool", () => {
  it("creates a genuinely new customer, which then becomes searchable", async () => {
    const name = `New Customer ${randomUUID()}`;

    const result = await createCustomerTool.execute({
      name,
      phone: "+91-90000-00066",
      billing_address: "5 Fresh Ave, Testville, TS 000000 (demo)",
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as { id: string; name: string };
      expect(data.name).toBe(name);

      const found = await searchCustomerTool.execute({ query: name });
      expect(found.ok).toBe(true);
      if (found.ok) {
        const foundData = found.data as {
          status: string;
          customer: { id: string };
        };
        expect(foundData.status).toBe("unique");
        expect(foundData.customer.id).toBe(data.id);
      }

      // Clean up so this ad hoc row doesn't linger past this test.
      await db.delete(customers).where(eq(customers.id, data.id));
    }
  });

  it("returns CUSTOMER_ALREADY_EXISTS and creates nothing for a colliding name", async () => {
    const before = await db.select().from(customers);

    const result = await createCustomerTool.execute({
      name: "ABC Interiors",
      phone: "+91-90000-00066",
      billing_address: "5 Fresh Ave, Testville, TS 000000 (demo)",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CUSTOMER_ALREADY_EXISTS");

    const after = await db.select().from(customers);
    expect(after).toHaveLength(before.length);
  });

  it("returns INVALID_TOOL_ARGUMENTS for a missing name", async () => {
    const result = await createCustomerTool.execute({
      phone: "+91-90000-00066",
      billing_address: "5 Fresh Ave, Testville, TS 000000 (demo)",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });
});

describe("propose_discount tool", () => {
  it("previews a valid discount without writing anything", async () => {
    const result = await proposeDiscountTool.execute({
      customer_id: discountTargetId,
      discount_bps: 500,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as { discountDisplay: string };
      expect(data.discountDisplay).toBe("5%");
    }

    const [current] = await db
      .select()
      .from(customers)
      .where(eq(customers.id, discountTargetId));
    expect(current.discountBps).toBe(0);
  });

  it("returns INVALID_DISCOUNT for an out-of-range rate", async () => {
    const result = await proposeDiscountTool.execute({
      customer_id: discountTargetId,
      discount_bps: 20_000,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_DISCOUNT");
  });

  it("returns CUSTOMER_NOT_FOUND for an unknown customer id", async () => {
    const result = await proposeDiscountTool.execute({
      customer_id: randomUUID(),
      discount_bps: 500,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CUSTOMER_NOT_FOUND");
  });

  it("returns INVALID_TOOL_ARGUMENTS for a missing discount_bps", async () => {
    const result = await proposeDiscountTool.execute({
      customer_id: discountTargetId,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });
});

describe("apply_discount tool", () => {
  it("actually sets the customer's discount", async () => {
    const result = await applyDiscountTool.execute({
      customer_id: discountTargetId,
      discount_bps: 500,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as { discountDisplay: string };
      expect(data.discountDisplay).toBe("5%");
    }

    const [current] = await db
      .select()
      .from(customers)
      .where(eq(customers.id, discountTargetId));
    expect(current.discountBps).toBe(500);
  });

  it("returns INVALID_DISCOUNT and changes nothing for an out-of-range rate", async () => {
    const before = await db
      .select()
      .from(customers)
      .where(eq(customers.id, discountTargetId));

    const result = await applyDiscountTool.execute({
      customer_id: discountTargetId,
      discount_bps: -1,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_DISCOUNT");

    const after = await db
      .select()
      .from(customers)
      .where(eq(customers.id, discountTargetId));
    expect(after).toEqual(before);
  });

  it("returns CUSTOMER_NOT_FOUND for an unknown customer id", async () => {
    const result = await applyDiscountTool.execute({
      customer_id: randomUUID(),
      discount_bps: 500,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CUSTOMER_NOT_FOUND");
  });

  it("returns INVALID_TOOL_ARGUMENTS for a missing discount_bps", async () => {
    const result = await applyDiscountTool.execute({
      customer_id: discountTargetId,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });
});
