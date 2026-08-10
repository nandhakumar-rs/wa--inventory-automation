import {
  boolean,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sku: text("sku").notNull(),
    name: text("name").notNull(),
    // Searchable normalized representation; also the natural key idempotent seeding upserts on.
    normalizedName: text("normalized_name").notNull(),
    // Integer paise, never floating-point currency.
    unitPricePaise: integer("unit_price_paise").notNull(),
    // Integer basis points; 1800 = 18%.
    taxRateBps: integer("tax_rate_bps").notNull(),
    // Informational only — display-only stock count, never read or written
    // by order/invoice creation. Deliberately NOT "inventory management"
    // (PRD §6 non-goal): nothing reserves, decrements, or blocks an order
    // based on this value.
    stockQuantity: integer("stock_quantity").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("products_sku_idx").on(table.sku),
    uniqueIndex("products_normalized_name_idx").on(table.normalizedName),
  ],
);
