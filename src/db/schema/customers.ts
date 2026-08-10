import {
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    // Searchable normalized representation; also the natural key idempotent seeding upserts on.
    normalizedName: text("normalized_name").notNull(),
    // Fictional demo value only — never real customer data.
    phone: text("phone").notNull(),
    // Fictional demo value only — never real customer data.
    billingAddress: text("billing_address").notNull(),
    // Basis points; 1000 = 10% off. Applied to the taxable subtotal before
    // tax in domain/money.ts. Set only via propose_discount + confirm_pending_action
    // (a real, deterministically-confirmed write since V4 — see ADR-0008)
    // or seed fixtures.
    discountBps: integer("discount_bps").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("customers_normalized_name_idx").on(table.normalizedName),
  ],
);
