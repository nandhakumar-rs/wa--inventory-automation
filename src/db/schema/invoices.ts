import {
  integer,
  jsonb,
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
