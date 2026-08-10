import { sql } from "drizzle-orm";
import { fileURLToPath } from "node:url";

import { env } from "@/lib/env/env";
import { normalizeName } from "@/lib/normalize";

import { db } from "../client";
import { customers, products } from "../schema";
import { customerFixtures } from "./fixtures/customers";
import { productFixtures } from "./fixtures/products";

// Upserts keyed on each table's natural unique key (normalizedName / sku) rather than
// the generated id, so rerunning this script updates existing rows instead of duplicating them.
export async function runSeed(): Promise<void> {
  if (env.NODE_ENV === "production") {
    throw new Error(
      "Refusing to run seed data against a production environment.",
    );
  }

  await db
    .insert(customers)
    .values(
      customerFixtures.map((customer) => ({
        ...customer,
        normalizedName: normalizeName(customer.name),
      })),
    )
    .onConflictDoUpdate({
      target: customers.normalizedName,
      set: {
        name: sql`excluded.name`,
        phone: sql`excluded.phone`,
        billingAddress: sql`excluded.billing_address`,
        updatedAt: sql`now()`,
      },
    });

  await db
    .insert(products)
    .values(
      productFixtures.map((product) => ({
        ...product,
        normalizedName: normalizeName(product.name),
      })),
    )
    .onConflictDoUpdate({
      target: products.sku,
      set: {
        name: sql`excluded.name`,
        normalizedName: sql`excluded.normalized_name`,
        unitPricePaise: sql`excluded.unit_price_paise`,
        taxRateBps: sql`excluded.tax_rate_bps`,
        stockQuantity: sql`excluded.stock_quantity`,
        updatedAt: sql`now()`,
      },
    });
}

async function main() {
  await runSeed();
  console.log("Seed complete.");
}

const isMainModule = process.argv[1] === fileURLToPath(import.meta.url);

if (isMainModule) {
  main()
    .then(() => process.exit(0))
    .catch((error: unknown) => {
      console.error("Seed failed:", error);
      process.exit(1);
    });
}
