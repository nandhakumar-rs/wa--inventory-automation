import { desc, eq, sql, type InferSelectModel } from "drizzle-orm";

import type { DbClient, Transaction } from "@/db/client";
import { invoices, type CustomerSnapshot } from "@/db/schema";

export type Invoice = InferSelectModel<typeof invoices>;

// Dashboard invoice-list rows (V5), most recent first. No JOIN needed —
// customerSnapshot is already denormalized on the invoice row itself, so
// a plain select avoids N+1 by construction (unlike orders, which have no
// equivalent snapshot and need orderRepository.listAll's JOIN instead).
export async function listAll(client: DbClient): Promise<Invoice[]> {
  return client.select().from(invoices).orderBy(desc(invoices.createdAt));
}

export async function findByOrderId(
  client: DbClient,
  orderId: string,
): Promise<Invoice | null> {
  const [invoice] = await client
    .select()
    .from(invoices)
    .where(eq(invoices.orderId, orderId));

  return invoice ?? null;
}

export async function findById(
  client: DbClient,
  invoiceId: string,
): Promise<Invoice | null> {
  const [invoice] = await client
    .select()
    .from(invoices)
    .where(eq(invoices.id, invoiceId));

  return invoice ?? null;
}

// Lookup by the human-readable number (e.g. "INV-1042") — the only invoice
// identifier a user ever sees, since raw ids never reach the chat surface.
export async function findByInvoiceNumber(
  client: DbClient,
  invoiceNumber: string,
): Promise<Invoice | null> {
  const [invoice] = await client
    .select()
    .from(invoices)
    .where(eq(invoices.invoiceNumber, invoiceNumber));

  return invoice ?? null;
}

export async function findByPdfToken(
  client: DbClient,
  pdfToken: string,
): Promise<Invoice | null> {
  const [invoice] = await client
    .select()
    .from(invoices)
    .where(eq(invoices.pdfToken, pdfToken));

  return invoice ?? null;
}

// Transaction-scoped only — nextval() is non-transactional (a value is
// consumed even if the surrounding transaction rolls back), so this must
// never be called from a read-only path. See ADR-0003.
export async function nextInvoiceNumber(tx: Transaction): Promise<string> {
  const [row] = await tx.execute<{ nextval: string }>(
    sql`select nextval('invoice_number_seq')`,
  );
  return `INV-${row.nextval}`;
}

// @internal — raw insert only, no validation. Used by createInvoice after
// buildPreparedInvoice has already validated inside the same transaction,
// and directly by tests to prove rollback behavior (see
// invoice-creation.test.ts). Do not call from application code outside
// invoiceService.ts.
export async function insertInvoice(
  tx: Transaction,
  input: {
    invoiceNumber: string;
    orderId: string;
    customerSnapshot: CustomerSnapshot;
    subtotalPaise: number;
    discountPaise: number;
    taxPaise: number;
    totalPaise: number;
    pdfToken: string;
  },
): Promise<Invoice> {
  const [invoice] = await tx.insert(invoices).values(input).returning();

  return invoice;
}
