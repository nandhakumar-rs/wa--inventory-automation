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

// Exact-only lookup (unlike searchByNormalizedName below, which also falls
// back to a partial match) — used to detect "does a customer with exactly
// this name already exist" before creating a new one.
export async function findByNormalizedName(
  client: DbClient,
  normalizedName: string,
): Promise<Customer | null> {
  const rows = await client
    .select()
    .from(customers)
    .where(eq(customers.normalizedName, normalizedName));
  return rows[0] ?? null;
}

// @internal — raw insert only, no validation or duplicate-checking (that's
// customerService.createCustomer's job, which relies on this failing with a
// 23505 on customers_normalized_name_idx for the concurrent-race case). Do
// not call from application code outside customerService.ts.
export async function insertCustomer(
  client: DbClient,
  input: {
    name: string;
    normalizedName: string;
    phone: string;
    billingAddress: string;
  },
): Promise<Customer> {
  const [customer] = await client.insert(customers).values(input).returning();
  return customer;
}

// @internal — raw update only, no validation (that's
// customerService.applyDiscount's job). Returns null if the customer no
// longer exists. Do not call from application code outside
// customerService.ts.
export async function updateDiscount(
  client: DbClient,
  customerId: string,
  discountBps: number,
): Promise<Customer | null> {
  const [customer] = await client
    .update(customers)
    .set({ discountBps, updatedAt: new Date() })
    .where(eq(customers.id, customerId))
    .returning();
  return customer ?? null;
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
