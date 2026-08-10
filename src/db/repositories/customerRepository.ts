import { eq, ilike, type InferSelectModel } from "drizzle-orm";

import type { DbClient } from "@/db/client";
import { customers } from "@/db/schema";

export type Customer = InferSelectModel<typeof customers>;

export async function listAll(client: DbClient) {
  return client.select().from(customers).orderBy(customers.name);
}

export async function findById(client: DbClient, id: string) {
  const rows = await client
    .select()
    .from(customers)
    .where(eq(customers.id, id));
  return rows[0] ?? null;
}

// Exact normalizedName match first (normalizedName is unique, so at most one
// row); falls back to a partial ILIKE match only when no exact match exists.
// Explicit ORDER BY makes the partial-match path deterministic, since
// Postgres does not otherwise guarantee row order for a multi-row match.
export async function searchByNormalizedName(
  client: DbClient,
  normalizedQuery: string,
) {
  const exact = await client
    .select()
    .from(customers)
    .where(eq(customers.normalizedName, normalizedQuery))
    .orderBy(customers.normalizedName, customers.id);

  if (exact.length > 0) {
    return exact;
  }

  return client
    .select()
    .from(customers)
    .where(ilike(customers.normalizedName, `%${normalizedQuery}%`))
    .orderBy(customers.normalizedName, customers.id);
}
