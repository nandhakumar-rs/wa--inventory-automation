import { and, eq, ilike, inArray, type InferSelectModel } from "drizzle-orm";

import type { DbClient } from "@/db/client";
import { products } from "@/db/schema";

export type Product = InferSelectModel<typeof products>;

export async function listAll(client: DbClient) {
  return client.select().from(products).orderBy(products.name);
}

export async function findById(client: DbClient, id: string) {
  const rows = await client.select().from(products).where(eq(products.id, id));
  return rows[0] ?? null;
}

// Active-only catalog listing — mirrors searchActive's "active = true"
// predicate rather than filtering listAll's results in application code, so
// the "which products are orderable" rule lives in exactly one place.
export async function listActive(client: DbClient) {
  return client
    .select()
    .from(products)
    .where(eq(products.active, true))
    .orderBy(products.name);
}

// One batched query for validating every line item's product in an order,
// instead of one SELECT per item (avoids N+1). Deliberately does NOT filter
// by active — prepareOrder needs to see and reject inactive products with a
// specific PRODUCT_INACTIVE error, distinct from PRODUCT_NOT_FOUND.
export async function findManyByIds(client: DbClient, ids: readonly string[]) {
  if (ids.length === 0) {
    return [];
  }
  return client.select().from(products).where(inArray(products.id, ids));
}

// Search only considers active = true products, so an inactive product is
// indistinguishable from a nonexistent one at search time by design — this
// is what FR-2 means by "search active products." PRODUCT_INACTIVE is only
// reachable later, when a caller already holds a resolved product id (see
// orderService.ts), not through search.
//
// Match order: exact SKU (case-insensitive) first, else exact normalizedName,
// else partial normalizedName. Explicit ORDER BY makes the partial-match
// path deterministic, since Postgres does not otherwise guarantee row order
// for a multi-row match.
export async function searchActive(
  client: DbClient,
  query: string,
  normalizedQuery: string,
) {
  const skuMatch = await client
    .select()
    .from(products)
    .where(and(eq(products.active, true), ilike(products.sku, query)))
    .orderBy(products.normalizedName, products.id);

  if (skuMatch.length > 0) {
    return skuMatch;
  }

  const exactNameMatch = await client
    .select()
    .from(products)
    .where(
      and(
        eq(products.active, true),
        eq(products.normalizedName, normalizedQuery),
      ),
    )
    .orderBy(products.normalizedName, products.id);

  if (exactNameMatch.length > 0) {
    return exactNameMatch;
  }

  return client
    .select()
    .from(products)
    .where(
      and(
        eq(products.active, true),
        ilike(products.normalizedName, `%${normalizedQuery}%`),
      ),
    )
    .orderBy(products.normalizedName, products.id);
}
