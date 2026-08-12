import {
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
