import { execSync } from "node:child_process";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/db/client";
import { customers } from "@/db/schema";
import { runSeed } from "@/db/seed/seed";
import { resolveCustomer, searchCustomers } from "@/services/customerService";

const AD_HOC_NAME = "Modern Furniture Co";
const AD_HOC_NORMALIZED_NAME = "modern furniture co";

beforeAll(async () => {
  execSync("npm run db:migrate", { stdio: "inherit" });
  await runSeed();
  await runSeed();

  // Ad hoc row to create a genuine multi-candidate collision with seeded
  // "Modern Spaces" on a "modern" query — the canonical seed fixtures (PRD
  // §18) are never modified for test scenarios.
  await db.insert(customers).values({
    name: AD_HOC_NAME,
    normalizedName: AD_HOC_NORMALIZED_NAME,
    phone: "+91-90000-00099",
    billingAddress: "1 Test Lane, Testville, TS 000000 (demo)",
  });
}, 30_000);

afterAll(async () => {
  await db
    .delete(customers)
    .where(eq(customers.normalizedName, AD_HOC_NORMALIZED_NAME));
});

describe("searchCustomers", () => {
  it("finds an exact normalized-name match", async () => {
    const result = await searchCustomers("ABC Interiors");

    expect(result.status).toBe("found");
    if (result.status === "found") {
      expect(result.candidates).toHaveLength(1);
      expect(result.candidates[0].name).toBe("ABC Interiors");
    }
  });

  it("finds a single partial-name match", async () => {
    const result = await searchCustomers("interiors");

    expect(result.status).toBe("found");
    if (result.status === "found") {
      expect(result.candidates).toHaveLength(1);
      expect(result.candidates[0].name).toBe("ABC Interiors");
    }
  });

  it("returns not_found for a query matching nothing", async () => {
    const result = await searchCustomers("Nonexistent Company Ltd");

    expect(result).toEqual({ status: "not_found" });
  });

  it("returns multiple candidates for an ambiguous partial match, deterministically ordered", async () => {
    const result = await searchCustomers("modern");

    expect(result.status).toBe("found");
    if (result.status === "found") {
      expect(result.candidates.map((c) => c.name)).toEqual([
        AD_HOC_NAME,
        "Modern Spaces",
      ]);
    }
  });
});

describe("resolveCustomer", () => {
  it("resolves an exact match to a single customer", async () => {
    const result = await resolveCustomer("Kumar Designs");

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.name).toBe("Kumar Designs");
    }
  });

  it("returns CUSTOMER_NOT_FOUND for no match", async () => {
    const result = await resolveCustomer("Nonexistent Company Ltd");

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("CUSTOMER_NOT_FOUND");
    }
  });

  it("returns CUSTOMER_AMBIGUOUS with both candidates for a multi-match query", async () => {
    const result = await resolveCustomer("modern");

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("CUSTOMER_AMBIGUOUS");
      const details = result.error.details as {
        candidates: { name: string }[];
      };
      expect(details.candidates.map((c) => c.name)).toEqual([
        AD_HOC_NAME,
        "Modern Spaces",
      ]);
    }
  });
});
