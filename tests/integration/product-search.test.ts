import { execSync } from "node:child_process";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/db/client";
import { products } from "@/db/schema";
import { runSeed } from "@/db/seed/seed";
import { resolveProduct, searchProducts } from "@/services/productService";

const AD_HOC_SKU = "CHAIR-B";
const AD_HOC_NAME = "Office Chair B";
const INACTIVE_SKU = "STOOL-X";
const INACTIVE_NAME = "Discontinued Stool";

beforeAll(async () => {
  execSync("npm run db:migrate", { stdio: "inherit" });
  await runSeed();
  await runSeed();

  // Ad hoc rows — the canonical seed fixtures (PRD §18) are never modified
  // for test scenarios.
  await db.insert(products).values([
    {
      sku: AD_HOC_SKU,
      name: AD_HOC_NAME,
      normalizedName: "office chair b",
      unitPricePaise: 410_000,
      taxRateBps: 1_800,
    },
    {
      sku: INACTIVE_SKU,
      name: INACTIVE_NAME,
      normalizedName: "discontinued stool",
      unitPricePaise: 100_000,
      taxRateBps: 1_800,
      active: false,
    },
  ]);
}, 30_000);

afterAll(async () => {
  await db.delete(products).where(eq(products.sku, AD_HOC_SKU));
  await db.delete(products).where(eq(products.sku, INACTIVE_SKU));
});

describe("searchProducts", () => {
  it("finds an exact SKU match (case-insensitive)", async () => {
    const result = await searchProducts("chair-a");

    expect(result.status).toBe("found");
    if (result.status === "found") {
      expect(result.candidates).toHaveLength(1);
      expect(result.candidates[0].sku).toBe("CHAIR-A");
    }
  });

  it("finds a single partial-name match", async () => {
    const result = await searchProducts("wardrobe");

    expect(result.status).toBe("found");
    if (result.status === "found") {
      expect(result.candidates).toHaveLength(1);
      expect(result.candidates[0].sku).toBe("WARDROBE-W12");
    }
  });

  it("returns not_found for a query matching nothing", async () => {
    const result = await searchProducts("Nonexistent Product Z");

    expect(result).toEqual({ status: "not_found" });
  });

  it("returns multiple candidates for an ambiguous partial match, deterministically ordered", async () => {
    const result = await searchProducts("office chair");

    expect(result.status).toBe("found");
    if (result.status === "found") {
      expect(result.candidates.map((c) => c.sku)).toEqual([
        "CHAIR-A",
        AD_HOC_SKU,
      ]);
    }
  });

  it("never returns an inactive product, even for an exact SKU match", async () => {
    const result = await searchProducts(INACTIVE_SKU);

    expect(result).toEqual({ status: "not_found" });
  });
});

describe("resolveProduct", () => {
  it("resolves an exact SKU match to a single product", async () => {
    const result = await resolveProduct("TABLE-B");

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.sku).toBe("TABLE-B");
    }
  });

  it("returns PRODUCT_NOT_FOUND for no match", async () => {
    const result = await resolveProduct("Nonexistent Product Z");

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("PRODUCT_NOT_FOUND");
    }
  });

  it("returns PRODUCT_AMBIGUOUS with both candidates for a multi-match query", async () => {
    const result = await resolveProduct("office chair");

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("PRODUCT_AMBIGUOUS");
      const details = result.error.details as { candidates: { sku: string }[] };
      expect(details.candidates.map((c) => c.sku)).toEqual([
        "CHAIR-A",
        AD_HOC_SKU,
      ]);
    }
  });
});
