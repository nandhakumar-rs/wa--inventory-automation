import { desc, eq, sql, type InferSelectModel } from "drizzle-orm";

import type { DbClient, Transaction } from "@/db/client";
import { customers, orderItems, orders } from "@/db/schema";

export type Order = InferSelectModel<typeof orders>;
export type OrderItem = InferSelectModel<typeof orderItems>;
export type OrderWithItems = { order: Order; items: OrderItem[] };

export type OrderSummary = {
  id: string;
  orderNumber: string;
  customerName: string;
  totalPaise: number;
  status: Order["status"];
  createdAt: Date;
};

// Dashboard order-list rows (V5). One JOIN for the customer's display name
// instead of a per-row lookup — avoids N+1 (CLAUDE.md). Deliberately does
// not fetch items; the detail view gets those separately via
// findItemsByOrderId, since a list view never needs them.
export async function listAll(client: DbClient): Promise<OrderSummary[]> {
  return client
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      customerName: customers.name,
      totalPaise: orders.totalPaise,
      status: orders.status,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .orderBy(desc(orders.createdAt));
}

export async function findByIdempotencyKey(
  client: DbClient,
  idempotencyKey: string,
): Promise<OrderWithItems | null> {
  const [order] = await client
    .select()
    .from(orders)
    .where(eq(orders.idempotencyKey, idempotencyKey));

  if (!order) {
    return null;
  }

  const items = await client
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id));

  return { order, items };
}

// Lookup by the human-readable number (e.g. "ORD-1042") — the only order
// identifier a user ever sees, since raw ids never reach the chat surface.
export async function findByOrderNumber(
  client: DbClient,
  orderNumber: string,
): Promise<Order | null> {
  const [order] = await client
    .select()
    .from(orders)
    .where(eq(orders.orderNumber, orderNumber));

  return order ?? null;
}

export async function findById(
  client: DbClient,
  orderId: string,
): Promise<Order | null> {
  const [order] = await client
    .select()
    .from(orders)
    .where(eq(orders.id, orderId));

  return order ?? null;
}

// Used by invoicePdfService to join an invoice's line items at render time —
// order_items rows are themselves already-immutable snapshots frozen at
// order-creation time, so this live join needs no separate invoice_items
// table.
export async function findItemsByOrderId(
  client: DbClient,
  orderId: string,
): Promise<OrderItem[]> {
  return client
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId));
}

// Transaction-scoped only — nextval() is non-transactional (a value is
// consumed even if the surrounding transaction rolls back), so this must
// never be called from a read-only path. See ADR-0002.
export async function nextOrderNumber(tx: Transaction): Promise<string> {
  const [row] = await tx.execute<{ nextval: string }>(
    sql`select nextval('order_number_seq')`,
  );
  return `ORD-${row.nextval}`;
}

// @internal — raw insert only, no validation. Used by createOrder after
// buildPreparedOrder has already validated inside the same transaction, and
// directly by tests to prove rollback behavior (see order-creation.test.ts).
// Do not call from application code outside orderService.ts.
export async function insertOrderWithItems(
  tx: Transaction,
  input: {
    orderNumber: string;
    customerId: string;
    idempotencyKey: string;
    subtotalPaise: number;
    discountPaise: number;
    taxPaise: number;
    totalPaise: number;
    items: Omit<typeof orderItems.$inferInsert, "id" | "orderId">[];
  },
): Promise<OrderWithItems> {
  const [order] = await tx
    .insert(orders)
    .values({
      orderNumber: input.orderNumber,
      customerId: input.customerId,
      idempotencyKey: input.idempotencyKey,
      subtotalPaise: input.subtotalPaise,
      discountPaise: input.discountPaise,
      taxPaise: input.taxPaise,
      totalPaise: input.totalPaise,
    })
    .returning();

  const items = await tx
    .insert(orderItems)
    .values(input.items.map((item) => ({ ...item, orderId: order.id })))
    .returning();

  return { order, items };
}
