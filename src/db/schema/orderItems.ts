import { integer, pgTable, text, uuid } from "drizzle-orm/pg-core";

import { orders } from "./orders";
import { products } from "./products";

export const orderItems = pgTable("order_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderId: uuid("order_id")
    .notNull()
    .references(() => orders.id),
  productId: uuid("product_id")
    .notNull()
    .references(() => products.id),
  // Immutable snapshots so later product edits cannot change historical totals.
  skuSnapshot: text("sku_snapshot").notNull(),
  nameSnapshot: text("name_snapshot").notNull(),
  quantity: integer("quantity").notNull(),
  unitPricePaise: integer("unit_price_paise").notNull(),
  taxRateBps: integer("tax_rate_bps").notNull(),
  subtotalPaise: integer("subtotal_paise").notNull(),
  // Immutable snapshot of the discount applied to this line at order-creation
  // time — like subtotal/tax, frozen even if a later order uses a different
  // discount_bps. See ADR-0009.
  discountPaise: integer("discount_paise").notNull().default(0),
  taxPaise: integer("tax_paise").notNull(),
  totalPaise: integer("total_paise").notNull(),
});
