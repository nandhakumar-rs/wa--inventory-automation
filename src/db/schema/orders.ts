import {
  integer,
  pgEnum,
  pgSequence,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { customers } from "./customers";

// Only 'confirmed' exists in V0/V1; future states are added by a migration when needed
// rather than widened to a plain text column now.
export const orderStatus = pgEnum("order_status", ["confirmed"]);

// Queried only inside createOrder's write transaction, never from prepareOrder's
// read path — sequences are non-transactional, so reading one during a preview
// would silently advance numbering even though nothing was written.
export const orderNumberSeq = pgSequence("order_number_seq", {
  startWith: 1000,
});

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderNumber: text("order_number").notNull(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    status: orderStatus("status").notNull().default("confirmed"),
    subtotalPaise: integer("subtotal_paise").notNull(),
    // Aggregate discount applied at order-creation time (sum of per-line
    // discounts) — an immutable snapshot of the discount_bps the model
    // supplied on that prepare_order call, like subtotal/tax. See ADR-0009.
    discountPaise: integer("discount_paise").notNull().default(0),
    taxPaise: integer("tax_paise").notNull(),
    totalPaise: integer("total_paise").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("orders_order_number_idx").on(table.orderNumber),
    uniqueIndex("orders_idempotency_key_idx").on(table.idempotencyKey),
  ],
);
