import {
  integer,
  jsonb,
  pgSequence,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { orders } from "./orders";

export type CustomerSnapshot = {
  name: string;
  phone: string;
  billingAddress: string;
};

// Queried only inside createInvoice's write transaction, never from a read
// path — nextval() is non-transactional. See ADR-0003.
export const invoiceNumberSeq = pgSequence("invoice_number_seq", {
  startWith: 1000,
});

export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceNumber: text("invoice_number").notNull(),
    // Unique: an order can have at most one invoice in this prototype.
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id),
    // Immutable billing details used on the PDF.
    customerSnapshot: jsonb("customer_snapshot")
      .notNull()
      .$type<CustomerSnapshot>(),
    subtotalPaise: integer("subtotal_paise").notNull(),
    // Snapshotted alongside the other figures so the printed breakdown can
    // reconcile: subtotal - discount + tax = total. Omitting it (before
    // ADR-0011) made discounted invoices appear arithmetically wrong.
    discountPaise: integer("discount_paise").notNull().default(0),
    taxPaise: integer("tax_paise").notNull(),
    totalPaise: integer("total_paise").notNull(),
    // Opaque token for controlled document retrieval.
    pdfToken: text("pdf_token").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("invoices_invoice_number_idx").on(table.invoiceNumber),
    uniqueIndex("invoices_order_id_idx").on(table.orderId),
    uniqueIndex("invoices_pdf_token_idx").on(table.pdfToken),
  ],
);
