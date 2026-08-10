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
    // tax in domain/money.ts. Set only via the propose_discount/apply_discount
    // agent tools or seed fixtures — see ADR-0006 for why those tools are an
    // interim, prompt-gated (not deterministically confirmed) write path.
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
