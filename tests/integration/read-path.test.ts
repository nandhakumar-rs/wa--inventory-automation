import { execSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";

import { customerFixtures } from "@/db/seed/fixtures/customers";
import { productFixtures } from "@/db/seed/fixtures/products";
import { runSeed } from "@/db/seed/seed";
import { normalizeName } from "@/lib/normalize";
import { listCustomers } from "@/services/customerService";
import { listProducts } from "@/services/productService";

beforeAll(async () => {
  execSync("npm run db:migrate", { stdio: "inherit" });
  // Seed twice up front so every test in this file observes the post-idempotent-rerun state.
  await runSeed();
  await runSeed();
}, 30_000);

describe("read path", () => {
  it("listCustomers returns exactly the seeded fictional customers", async () => {
    const result = await listCustomers();

    expect(result).toHaveLength(customerFixtures.length);

    const sortedFixtures = [...customerFixtures].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    result.forEach((customer, index) => {
      const fixture = sortedFixtures[index];
      expect(customer.name).toBe(fixture.name);
      expect(customer.normalizedName).toBe(normalizeName(fixture.name));
      expect(customer.phone).toBe(fixture.phone);
      expect(customer.billingAddress).toBe(fixture.billingAddress);
      expect(typeof customer.id).toBe("string");
    });
  });

  it("listProducts returns exactly the seeded products with correct paise/bps", async () => {
    const result = await listProducts();

    expect(result).toHaveLength(productFixtures.length);

    const sortedFixtures = [...productFixtures].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    result.forEach((product, index) => {
      const fixture = sortedFixtures[index];
      expect(product.sku).toBe(fixture.sku);
      expect(product.name).toBe(fixture.name);
      expect(product.normalizedName).toBe(normalizeName(fixture.name));
      expect(product.unitPricePaise).toBe(fixture.unitPricePaise);
      expect(Number.isInteger(product.unitPricePaise)).toBe(true);
      expect(product.taxRateBps).toBe(fixture.taxRateBps);
      expect(Number.isInteger(product.taxRateBps)).toBe(true);
      expect(product.active).toBe(true);
    });
  });

  it("seeding twice does not create duplicate rows", async () => {
    // beforeAll already seeded twice; re-seed once more here and confirm counts still hold.
    await runSeed();

    const [customersResult, productsResult] = await Promise.all([
      listCustomers(),
      listProducts(),
    ]);

    expect(customersResult).toHaveLength(customerFixtures.length);
    expect(productsResult).toHaveLength(productFixtures.length);
  });
});
