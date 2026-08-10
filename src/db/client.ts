import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { env } from "@/lib/env/env";

import * as schema from "./schema";

const queryClient = postgres(env.DATABASE_URL);

export const db = drizzle(queryClient, { schema });

// Derived (not hand-reconstructed) from db.transaction's own signature, so it
// stays correct even if Drizzle's internal generic parameters change.
export type Transaction = Parameters<typeof db.transaction>[0] extends (
  tx: infer T,
) => Promise<unknown>
  ? T
  : never;

// Repositories accept either the module-level db or a transaction handle,
// so the same query/validation logic can run as a read-only preview or
// inside a write transaction without duplication.
export type DbClient = typeof db | Transaction;
