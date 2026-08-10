import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { cancelPendingActionTool } from "@/agent/tools/cancelPendingAction";
import { confirmPendingActionTool } from "@/agent/tools/confirmPendingAction";
import { estimatePriceTool } from "@/agent/tools/estimatePrice";
import { getInvoiceTool } from "@/agent/tools/getInvoice";
import { getOrderTool } from "@/agent/tools/getOrder";
import { getProductTool } from "@/agent/tools/getProduct";
import { listProductsTool } from "@/agent/tools/listProducts";
import { prepareOrderTool } from "@/agent/tools/prepareOrder";
import { proposeCustomerTool } from "@/agent/tools/proposeCustomer";
import { proposeDiscountTool } from "@/agent/tools/proposeDiscount";
import { proposeInvoiceTool } from "@/agent/tools/proposeInvoice";
import { searchCustomerTool } from "@/agent/tools/searchCustomer";
import { searchProductTool } from "@/agent/tools/searchProduct";
import type { ToolContext } from "@/agent/tools/types";
import { db } from "@/db/client";
import * as conversationRepository from "@/db/repositories/conversationRepository";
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

// A single shared conversation for the read-only tools (search/list/get/
// estimate), which either ignore context entirely or never write a pending
// action — no isolation concerns between tests. prepare_order/
// propose_customer/propose_discount/confirm/cancel each get their own fresh
// conversation instead (see newContext below), since those write a real
// pending_actions row and confirm/cancel resolve "the latest one for this
// conversation" — sharing one across tests would let them interfere.
let sharedContext: ToolContext;

async function newContext(): Promise<ToolContext> {
  const conversation = await conversationRepository.insert(db);
  return { conversationId: conversation.id };
}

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

  sharedContext = await newContext();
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
    const result = await searchCustomerTool.execute(
      { query: "ABC Interiors" },
      sharedContext,
    );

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
    const result = await searchCustomerTool.execute(
      { query: "modern" },
      sharedContext,
    );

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
    const result = await searchCustomerTool.execute(
      { query: "Nonexistent Company Ltd" },
      sharedContext,
    );

    expect(result).toEqual({ ok: true, data: { status: "not_found" } });
  });

  it("returns INVALID_TOOL_ARGUMENTS for a missing query", async () => {
    const result = await searchCustomerTool.execute({}, sharedContext);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
    }
  });
});

describe("search_product tool", () => {
  it("returns a unique match with authoritative display pricing", async () => {
    const result = await searchProductTool.execute(
      { query: "chair-a" },
      sharedContext,
    );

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
    const result = await searchProductTool.execute(
      { query: "office chair" },
      sharedContext,
    );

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
    const result = await searchProductTool.execute(
      { query: INACTIVE_PRODUCT_SKU },
      sharedContext,
    );

    expect(result).toEqual({ ok: true, data: { status: "not_found" } });
  });

  it("returns INVALID_TOOL_ARGUMENTS for a missing query", async () => {
    const result = await searchProductTool.execute({}, sharedContext);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
    }
  });
});

describe("list_products tool", () => {
  it("lists active products with display pricing, excluding inactive ones", async () => {
    const result = await listProductsTool.execute({}, sharedContext);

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
    const result = await listProductsTool.execute(
      { unexpected: "field" },
      sharedContext,
    );

    expect(result.ok).toBe(true);
  });
});

describe("get_product tool", () => {
  it("returns PRODUCT_NOT_FOUND for a nonexistent product id", async () => {
    const result = await getProductTool.execute(
      { product_id: randomUUID() },
      sharedContext,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("PRODUCT_NOT_FOUND");
  });

  it("returns full detail for an active product, including stock", async () => {
    const result = await getProductTool.execute(
      { product_id: chairAId },
      sharedContext,
    );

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
    const result = await getProductTool.execute(
      { product_id: inactiveProductId },
      sharedContext,
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as Record<string, unknown>;
      expect(data.sku).toBe(INACTIVE_PRODUCT_SKU);
      expect(data.active).toBe(false);
    }
  });

  it("returns INVALID_TOOL_ARGUMENTS for a missing product_id", async () => {
    const result = await getProductTool.execute({}, sharedContext);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });

  it("returns INVALID_TOOL_ARGUMENTS, not a crash, for a non-uuid product_id", async () => {
    const result = await getProductTool.execute(
      { product_id: "Office Chair A" },
      sharedContext,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });
});

describe("prepare_order tool", () => {
  it("computes the PRD worked-example totals", async () => {
    const result = await prepareOrderTool.execute(
      {
        customer_id: abcInteriorsId,
        items: [
          { product_id: chairAId, quantity: 10 },
          { product_id: tableBId, quantity: 2 },
        ],
      },
      await newContext(),
    );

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
    const result = await prepareOrderTool.execute(
      {
        customer_id: randomUUID(),
        items: [{ product_id: chairAId, quantity: 1 }],
      },
      await newContext(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CUSTOMER_NOT_FOUND");
  });

  it("returns PRODUCT_NOT_FOUND for an unknown product id", async () => {
    const result = await prepareOrderTool.execute(
      {
        customer_id: abcInteriorsId,
        items: [{ product_id: randomUUID(), quantity: 1 }],
      },
      await newContext(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("PRODUCT_NOT_FOUND");
  });

  it("returns PRODUCT_INACTIVE for an inactive product id", async () => {
    const result = await prepareOrderTool.execute(
      {
        customer_id: abcInteriorsId,
        items: [{ product_id: inactiveProductId, quantity: 1 }],
      },
      await newContext(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("PRODUCT_INACTIVE");
  });

  it("returns INVALID_QUANTITY for a non-positive quantity", async () => {
    const result = await prepareOrderTool.execute(
      {
        customer_id: abcInteriorsId,
        items: [{ product_id: chairAId, quantity: 0 }],
      },
      await newContext(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_QUANTITY");
  });

  it("returns EMPTY_ORDER_ITEMS for an empty items array", async () => {
    const result = await prepareOrderTool.execute(
      { customer_id: abcInteriorsId, items: [] },
      await newContext(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("EMPTY_ORDER_ITEMS");
  });

  it("returns DUPLICATE_LINE_ITEM when the same product appears twice", async () => {
    const result = await prepareOrderTool.execute(
      {
        customer_id: abcInteriorsId,
        items: [
          { product_id: chairAId, quantity: 5 },
          { product_id: chairAId, quantity: 3 },
        ],
      },
      await newContext(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("DUPLICATE_LINE_ITEM");
  });

  it("returns INVALID_TOOL_ARGUMENTS for a missing customer_id", async () => {
    const result = await prepareOrderTool.execute(
      { items: [{ product_id: chairAId, quantity: 1 }] },
      await newContext(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });

  it("returns INVALID_TOOL_ARGUMENTS, not a crash, for a customer name passed as customer_id", async () => {
    const result = await prepareOrderTool.execute(
      {
        customer_id: "Raju",
        items: [{ product_id: chairAId, quantity: 1 }],
      },
      await newContext(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });

  it("applies the customer's discount to a real order preview, per ADR-0007", async () => {
    const result = await prepareOrderTool.execute(
      {
        customer_id: discountCustomerId,
        items: [{ product_id: chairAId, quantity: 10 }],
      },
      await newContext(),
    );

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
    const result = await estimatePriceTool.execute(
      { items: [{ product_id: chairAId, quantity: 10 }] },
      sharedContext,
    );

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
    const result = await estimatePriceTool.execute(
      {
        customer_id: discountCustomerId,
        items: [{ product_id: chairAId, quantity: 10 }],
      },
      sharedContext,
    );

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
    const result = await estimatePriceTool.execute(
      {
        customer_id: randomUUID(),
        items: [{ product_id: chairAId, quantity: 1 }],
      },
      sharedContext,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CUSTOMER_NOT_FOUND");
  });

  it("returns EMPTY_ORDER_ITEMS for an empty items array", async () => {
    const result = await estimatePriceTool.execute(
      { items: [] },
      sharedContext,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("EMPTY_ORDER_ITEMS");
  });

  it("returns INVALID_TOOL_ARGUMENTS for missing items", async () => {
    const result = await estimatePriceTool.execute({}, sharedContext);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });

  it("returns INVALID_TOOL_ARGUMENTS, not a crash, for a customer name passed as customer_id", async () => {
    const result = await estimatePriceTool.execute(
      {
        customer_id: "Raju",
        items: [{ product_id: chairAId, quantity: 1 }],
      },
      sharedContext,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });
});

describe("get_order tool", () => {
  it("returns ORDER_NOT_FOUND for a nonexistent order id", async () => {
    const result = await getOrderTool.execute(
      { order_id: randomUUID() },
      sharedContext,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("ORDER_NOT_FOUND");
  });

  it("returns order status/items/totals with no internal fields leaked", async () => {
    const result = await getOrderTool.execute(
      { order_id: seededOrderId },
      sharedContext,
    );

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
    const result = await getOrderTool.execute({}, sharedContext);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });

  it("returns INVALID_TOOL_ARGUMENTS, not a crash, for a non-uuid order_id", async () => {
    const result = await getOrderTool.execute(
      { order_id: seededOrderNumber },
      sharedContext,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });
});

describe("get_invoice tool", () => {
  it("returns INVOICE_NOT_FOUND for a nonexistent invoice id", async () => {
    const result = await getInvoiceTool.execute(
      { invoice_id: randomUUID() },
      sharedContext,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVOICE_NOT_FOUND");
  });

  it("returns invoice details with pdfToken and address/phone excluded", async () => {
    const result = await getInvoiceTool.execute(
      { invoice_id: seededInvoiceId },
      sharedContext,
    );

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
    const result = await getInvoiceTool.execute({}, sharedContext);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });

  it("returns INVALID_TOOL_ARGUMENTS, not a crash, for a non-uuid invoice_id", async () => {
    const result = await getInvoiceTool.execute(
      { invoice_id: "not-an-id" },
      sharedContext,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });
});

describe("propose_customer tool", () => {
  it("previews a genuinely new customer without writing anything", async () => {
    const name = `New Prospect ${randomUUID()}`;

    const result = await proposeCustomerTool.execute(
      {
        name,
        phone: "+91-90000-00077",
        billing_address: "9 New Lane, Testville, TS 000000 (demo)",
      },
      await newContext(),
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      const data = result.data as Record<string, unknown>;
      expect(data.name).toBe(name);
      expect(data.phone).toBe("+91-90000-00077");
    }

    const found = await searchCustomerTool.execute(
      { query: name },
      sharedContext,
    );
    expect(found).toEqual({ ok: true, data: { status: "not_found" } });
  });

  it("returns CUSTOMER_ALREADY_EXISTS for an existing customer name", async () => {
    const result = await proposeCustomerTool.execute(
      {
        name: "ABC Interiors",
        phone: "+91-90000-00077",
        billing_address: "9 New Lane, Testville, TS 000000 (demo)",
      },
      await newContext(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("CUSTOMER_ALREADY_EXISTS");
      const details = result.error.details as { customerId: string };
      expect(details.customerId).toBe(abcInteriorsId);
    }
  });

  it("returns INVALID_TOOL_ARGUMENTS for a missing phone", async () => {
    const result = await proposeCustomerTool.execute(
      { name: "Someone New", billing_address: "Somewhere" },
      await newContext(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });
});

describe("propose_discount tool", () => {
  it("previews a valid discount without writing anything", async () => {
    const result = await proposeDiscountTool.execute(
      { customer_id: discountTargetId, discount_bps: 500 },
      await newContext(),
    );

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
    const result = await proposeDiscountTool.execute(
      { customer_id: discountTargetId, discount_bps: 20_000 },
      await newContext(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_DISCOUNT");
  });

  it("returns CUSTOMER_NOT_FOUND for an unknown customer id", async () => {
    const result = await proposeDiscountTool.execute(
      { customer_id: randomUUID(), discount_bps: 500 },
      await newContext(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CUSTOMER_NOT_FOUND");
  });

  it("returns INVALID_TOOL_ARGUMENTS, not a crash, for a customer name passed as customer_id", async () => {
    const result = await proposeDiscountTool.execute(
      { customer_id: "Raju", discount_bps: 1000 },
      await newContext(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });

  it("returns INVALID_TOOL_ARGUMENTS for a missing discount_bps", async () => {
    const result = await proposeDiscountTool.execute(
      { customer_id: discountTargetId },
      await newContext(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TOOL_ARGUMENTS");
  });
});

// V4: create_customer/apply_discount are no longer directly callable tools —
// confirm_pending_action is the only way any propose_* preview becomes a
// real write (ADR-0008, superseding ADR-0006). These tests exercise the
// full propose -> confirm/cancel flow through the tool layer, for all four
// pending-action types. Deeper concurrency/expiry/invalid-state coverage
// lives in tests/integration/pending-action-confirmation.test.ts (Step 5).
describe("confirm_pending_action / cancel_pending_action tools", () => {
  it("returns PENDING_ACTION_NOT_FOUND when nothing was ever proposed", async () => {
    const result = await confirmPendingActionTool.execute(
      {},
      await newContext(),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("PENDING_ACTION_NOT_FOUND");
    }
  });

  it("confirms a prepared order, creating exactly one order", async () => {
    const context = await newContext();
    const prepared = await prepareOrderTool.execute(
      {
        customer_id: abcInteriorsId,
        items: [{ product_id: chairAId, quantity: 1 }],
      },
      context,
    );
    expect(prepared.ok).toBe(true);

    const confirmed = await confirmPendingActionTool.execute({}, context);
    expect(confirmed.ok).toBe(true);
    if (confirmed.ok) {
      const data = confirmed.data as {
        type: string;
        orderNumber: string;
        totalDisplay: string;
      };
      expect(data.type).toBe("create_order");
      expect(data.orderNumber).toMatch(/^ORD-/);
    }

    // Confirming again is idempotent — same result, not a second order.
    const confirmedAgain = await confirmPendingActionTool.execute({}, context);
    expect(confirmedAgain.ok).toBe(true);
    if (confirmed.ok && confirmedAgain.ok) {
      expect(confirmedAgain.data).toEqual(confirmed.data);
    }
  });

  it("cancels a prepared order instead of confirming it, creating nothing", async () => {
    const context = await newContext();
    const prepared = await prepareOrderTool.execute(
      {
        customer_id: abcInteriorsId,
        items: [{ product_id: chairAId, quantity: 1 }],
      },
      context,
    );
    expect(prepared.ok).toBe(true);

    const cancelled = await cancelPendingActionTool.execute({}, context);
    expect(cancelled.ok).toBe(true);

    const confirmAfterCancel = await confirmPendingActionTool.execute(
      {},
      context,
    );
    expect(confirmAfterCancel.ok).toBe(false);
    if (!confirmAfterCancel.ok) {
      expect(confirmAfterCancel.error.code).toBe("PENDING_ACTION_NOT_FOUND");
    }
  });

  it("confirms a proposed customer, which then becomes searchable", async () => {
    const context = await newContext();
    const name = `New Customer ${randomUUID()}`;
    const proposed = await proposeCustomerTool.execute(
      {
        name,
        phone: "+91-90000-00066",
        billing_address: "5 Fresh Ave, Testville, TS 000000 (demo)",
      },
      context,
    );
    expect(proposed.ok).toBe(true);

    const confirmed = await confirmPendingActionTool.execute({}, context);
    expect(confirmed.ok).toBe(true);
    if (confirmed.ok) {
      const data = confirmed.data as { type: string; name: string };
      expect(data.type).toBe("create_customer");
      expect(data.name).toBe(name);
    }

    const found = await searchCustomerTool.execute(
      { query: name },
      sharedContext,
    );
    expect(found.ok).toBe(true);
    if (found.ok) {
      const foundData = found.data as { status: string };
      expect(foundData.status).toBe("unique");
    }

    // Confirming a second time re-fetches rather than erroring or
    // duplicating — see pendingActionService.ts's create_customer branch.
    const confirmedAgain = await confirmPendingActionTool.execute({}, context);
    expect(confirmedAgain.ok).toBe(true);

    await db
      .delete(customers)
      .where(eq(customers.normalizedName, name.toLowerCase()));
  });

  it("returns CUSTOMER_ALREADY_EXISTS and creates nothing for a colliding proposed name", async () => {
    const context = await newContext();
    const before = await db.select().from(customers);

    const proposed = await proposeCustomerTool.execute(
      {
        name: "ABC Interiors",
        phone: "+91-90000-00066",
        billing_address: "5 Fresh Ave, Testville, TS 000000 (demo)",
      },
      context,
    );
    // propose_customer itself already rejects the collision — there is
    // nothing to confirm.
    expect(proposed.ok).toBe(false);
    if (!proposed.ok) {
      expect(proposed.error.code).toBe("CUSTOMER_ALREADY_EXISTS");
    }

    const after = await db.select().from(customers);
    expect(after).toHaveLength(before.length);
  });

  it("confirms a proposed discount, actually setting it", async () => {
    const context = await newContext();
    const proposed = await proposeDiscountTool.execute(
      { customer_id: discountTargetId, discount_bps: 500 },
      context,
    );
    expect(proposed.ok).toBe(true);

    const confirmed = await confirmPendingActionTool.execute({}, context);
    expect(confirmed.ok).toBe(true);
    if (confirmed.ok) {
      const data = confirmed.data as {
        type: string;
        discountDisplay: string;
      };
      expect(data.type).toBe("apply_discount");
      expect(data.discountDisplay).toBe("5%");
    }

    const [current] = await db
      .select()
      .from(customers)
      .where(eq(customers.id, discountTargetId));
    expect(current.discountBps).toBe(500);

    // Confirming twice is idempotent — same discount, no error.
    const confirmedAgain = await confirmPendingActionTool.execute({}, context);
    expect(confirmedAgain.ok).toBe(true);
    const [afterSecondConfirm] = await db
      .select()
      .from(customers)
      .where(eq(customers.id, discountTargetId));
    expect(afterSecondConfirm.discountBps).toBe(500);
  });

  it("cancels a proposed discount instead of confirming it, changing nothing", async () => {
    const context = await newContext();
    const before = await db
      .select()
      .from(customers)
      .where(eq(customers.id, discountTargetId));

    const proposed = await proposeDiscountTool.execute(
      { customer_id: discountTargetId, discount_bps: 999 },
      context,
    );
    expect(proposed.ok).toBe(true);

    const cancelled = await cancelPendingActionTool.execute({}, context);
    expect(cancelled.ok).toBe(true);

    const after = await db
      .select()
      .from(customers)
      .where(eq(customers.id, discountTargetId));
    expect(after).toEqual(before);
  });
});

// V4 Step 4: propose_invoice resolves "the order this conversation most
// recently confirmed" without the model ever supplying an order id — see
// pendingActionService.preparePendingInvoiceForLastOrder.
describe("propose_invoice tool", () => {
  it("returns ORDER_NOT_FOUND when no order has been confirmed in this conversation", async () => {
    const result = await proposeInvoiceTool.execute({}, await newContext());

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("ORDER_NOT_FOUND");
  });

  it("resolves the just-confirmed order and, once confirmed, creates a real invoice", async () => {
    const context = await newContext();
    const prepared = await prepareOrderTool.execute(
      {
        customer_id: abcInteriorsId,
        items: [{ product_id: chairAId, quantity: 1 }],
      },
      context,
    );
    expect(prepared.ok).toBe(true);

    const orderConfirmed = await confirmPendingActionTool.execute({}, context);
    expect(orderConfirmed.ok).toBe(true);
    const orderNumber =
      orderConfirmed.ok &&
      (orderConfirmed.data as { orderNumber: string }).orderNumber;

    const proposedInvoice = await proposeInvoiceTool.execute({}, context);
    expect(proposedInvoice.ok).toBe(true);
    if (proposedInvoice.ok) {
      const data = proposedInvoice.data as {
        orderNumber: string;
        customerName: string;
      };
      expect(data.orderNumber).toBe(orderNumber);
      expect(data.customerName).toBe("ABC Interiors");
    }

    const invoiceConfirmed = await confirmPendingActionTool.execute(
      {},
      context,
    );
    expect(invoiceConfirmed.ok).toBe(true);
    if (invoiceConfirmed.ok) {
      const data = invoiceConfirmed.data as {
        type: string;
        invoiceNumber: string;
      };
      expect(data.type).toBe("generate_invoice");
      expect(data.invoiceNumber).toMatch(/^INV-/);
    }

    // Idempotent on repeat confirm — same invoice, not a second one.
    const invoiceConfirmedAgain = await confirmPendingActionTool.execute(
      {},
      context,
    );
    expect(invoiceConfirmedAgain.ok).toBe(true);
    if (invoiceConfirmed.ok && invoiceConfirmedAgain.ok) {
      expect(invoiceConfirmedAgain.data).toEqual(invoiceConfirmed.data);
    }
  });

  it("still resolves the confirmed order even after a different pending action type happened afterward", async () => {
    const context = await newContext();
    const prepared = await prepareOrderTool.execute(
      {
        customer_id: abcInteriorsId,
        items: [{ product_id: chairAId, quantity: 1 }],
      },
      context,
    );
    expect(prepared.ok).toBe(true);
    const orderConfirmed = await confirmPendingActionTool.execute({}, context);
    expect(orderConfirmed.ok).toBe(true);

    // A discount proposed (and left unconfirmed) in the same conversation
    // afterward is now the "latest" pending_actions row by createdAt, but
    // propose_invoice must still resolve the order, not be confused by it.
    const proposedDiscount = await proposeDiscountTool.execute(
      { customer_id: discountTargetId, discount_bps: 250 },
      context,
    );
    expect(proposedDiscount.ok).toBe(true);

    const proposedInvoice = await proposeInvoiceTool.execute({}, context);
    expect(proposedInvoice.ok).toBe(true);
  });
});
