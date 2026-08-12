import { execSync } from "node:child_process";
import { count, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { db } from "@/db/client";
import * as conversationRepository from "@/db/repositories/conversationRepository";
import * as pendingActionRepository from "@/db/repositories/pendingActionRepository";
import { customers, orders } from "@/db/schema";
import { runSeed } from "@/db/seed/seed";
import { resolveCustomer } from "@/services/customerService";
import {
  cancelPendingAction,
  confirmPendingAction,
  preparePendingCustomer,
  preparePendingInvoiceForLastOrder,
  preparePendingOrder,
} from "@/services/pendingActionService";
import { resolveProduct } from "@/services/productService";

let abcInteriorsId: string;
let chairAId: string;

async function newConversationId(): Promise<string> {
  const conversation = await conversationRepository.insert(db);
  return conversation.id;
}

async function orderCount(): Promise<number> {
  const [row] = await db.select({ value: count() }).from(orders);
  return row.value;
}

beforeAll(async () => {
  execSync("npm run db:migrate", { stdio: "inherit" });
  await runSeed();

  const customerResult = await resolveCustomer("ABC Interiors");
  const chairResult = await resolveProduct("CHAIR-A");
  if (!customerResult.ok || !chairResult.ok) {
    throw new Error(
      "Seed data was not found — cannot run pending-action confirmation tests.",
    );
  }
  abcInteriorsId = customerResult.value.id;
  chairAId = chairResult.value.id;
}, 30_000);

describe("confirmPendingAction — concurrent/repeated confirmation", () => {
  it("resolves two concurrent confirms of the same order to exactly one order", async () => {
    const conversationId = await newConversationId();
    const before = await orderCount();
    const prepared = await preparePendingOrder(conversationId, {
      customerId: abcInteriorsId,
      items: [{ productId: chairAId, quantity: 1 }],
    });
    expect(prepared.ok).toBe(true);

    const [r1, r2] = await Promise.all([
      confirmPendingAction(conversationId),
      confirmPendingAction(conversationId),
    ]);

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    if (
      r1.ok &&
      r2.ok &&
      r1.value.type === "create_order" &&
      r2.value.type === "create_order"
    ) {
      expect(r1.value.result.order.id).toBe(r2.value.result.order.id);
    }

    const after = await orderCount();
    expect(after).toBe(before + 1);
  });

  it("resolves two sequential confirms of the same order to the same result", async () => {
    const conversationId = await newConversationId();
    const before = await orderCount();
    const prepared = await preparePendingOrder(conversationId, {
      customerId: abcInteriorsId,
      items: [{ productId: chairAId, quantity: 1 }],
    });
    expect(prepared.ok).toBe(true);

    const first = await confirmPendingAction(conversationId);
    const second = await confirmPendingAction(conversationId);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (
      first.ok &&
      second.ok &&
      first.value.type === "create_order" &&
      second.value.type === "create_order"
    ) {
      expect(second.value.result.order.id).toBe(first.value.result.order.id);
    }

    const after = await orderCount();
    expect(after).toBe(before + 1);
  });

  it("modifying before confirming (a second prepare_order) replaces what confirm acts on", async () => {
    const conversationId = await newConversationId();
    const before = await orderCount();

    const firstPreview = await preparePendingOrder(conversationId, {
      customerId: abcInteriorsId,
      items: [{ productId: chairAId, quantity: 1 }],
    });
    expect(firstPreview.ok).toBe(true);
    if (!firstPreview.ok) return;

    // The user changes their mind before confirming — a second prepare_order
    // for the same conversation, different quantity. PRD's V4 exit check:
    // "modification creates a new preview."
    const secondPreview = await preparePendingOrder(conversationId, {
      customerId: abcInteriorsId,
      items: [{ productId: chairAId, quantity: 5 }],
    });
    expect(secondPreview.ok).toBe(true);
    if (!secondPreview.ok) return;
    expect(secondPreview.value.pendingActionId).not.toBe(
      firstPreview.value.pendingActionId,
    );

    const confirmed = await confirmPendingAction(conversationId);
    expect(confirmed.ok).toBe(true);
    if (confirmed.ok && confirmed.value.type === "create_order") {
      // quantity 5, not the first preview's quantity 1 — the second
      // (modified) preview is what got written.
      expect(confirmed.value.result.order.subtotalPaise).toBe(
        secondPreview.value.preview.subtotalPaise,
      );
      expect(confirmed.value.result.order.subtotalPaise).not.toBe(
        firstPreview.value.preview.subtotalPaise,
      );
    }

    // Only one order was created — the superseded first preview never got
    // confirmed on its own.
    const after = await orderCount();
    expect(after).toBe(before + 1);
  });

  it("does not create an order for a cancelled pending action, and rejects confirming it afterward", async () => {
    const conversationId = await newConversationId();
    const before = await orderCount();
    const prepared = await preparePendingOrder(conversationId, {
      customerId: abcInteriorsId,
      items: [{ productId: chairAId, quantity: 1 }],
    });
    expect(prepared.ok).toBe(true);

    const cancelled = await cancelPendingAction(conversationId);
    expect(cancelled.ok).toBe(true);

    const confirmAfterCancel = await confirmPendingAction(conversationId);
    expect(confirmAfterCancel.ok).toBe(false);
    if (!confirmAfterCancel.ok) {
      expect(confirmAfterCancel.error.code).toBe("PENDING_ACTION_NOT_FOUND");
    }

    const after = await orderCount();
    expect(after).toBe(before);
  });

  it("rejects confirming an expired pending action and creates nothing", async () => {
    const conversationId = await newConversationId();
    const before = await orderCount();
    const prepared = await preparePendingOrder(conversationId, {
      customerId: abcInteriorsId,
      items: [{ productId: chairAId, quantity: 1 }],
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;

    await db.execute(
      `update pending_actions set expires_at = now() - interval '1 hour' where id = '${prepared.value.pendingActionId}'`,
    );

    const result = await confirmPendingAction(conversationId);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("PENDING_ACTION_EXPIRED");
    }

    const after = await orderCount();
    expect(after).toBe(before);

    const row = await pendingActionRepository.findById(
      db,
      prepared.value.pendingActionId,
    );
    expect(row?.status).toBe("expired");
  });

  it("rejects cancelling an already-executed pending action", async () => {
    const conversationId = await newConversationId();
    const prepared = await preparePendingOrder(conversationId, {
      customerId: abcInteriorsId,
      items: [{ productId: chairAId, quantity: 1 }],
    });
    expect(prepared.ok).toBe(true);

    const confirmed = await confirmPendingAction(conversationId);
    expect(confirmed.ok).toBe(true);

    const cancelledAfterExecuted = await cancelPendingAction(conversationId);
    expect(cancelledAfterExecuted.ok).toBe(false);
    if (!cancelledAfterExecuted.ok) {
      expect(cancelledAfterExecuted.error.code).toBe(
        "PENDING_ACTION_ALREADY_EXECUTED",
      );
    }
  });

  it("returns PENDING_ACTION_NOT_FOUND for a conversation that never proposed anything", async () => {
    const conversationId = await newConversationId();

    const confirmResult = await confirmPendingAction(conversationId);
    expect(confirmResult.ok).toBe(false);
    if (!confirmResult.ok) {
      expect(confirmResult.error.code).toBe("PENDING_ACTION_NOT_FOUND");
    }

    const cancelResult = await cancelPendingAction(conversationId);
    expect(cancelResult.ok).toBe(false);
    if (!cancelResult.ok) {
      expect(cancelResult.error.code).toBe("PENDING_ACTION_NOT_FOUND");
    }
  });

  // Discount is a plain input on prepare_order (ADR-0009), not its own write
  // — these two tests prove it round-trips correctly through the same
  // confirmation mechanism the order itself goes through.
  it("confirming a prepare_order with a discount persists exactly that discount onto the created order", async () => {
    const conversationId = await newConversationId();
    const prepared = await preparePendingOrder(conversationId, {
      customerId: abcInteriorsId,
      items: [{ productId: chairAId, quantity: 1 }],
      discountBps: 1_000, // 10%
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.value.preview.discountPaise).toBeGreaterThan(0);

    const confirmed = await confirmPendingAction(conversationId);
    expect(confirmed.ok).toBe(true);
    if (confirmed.ok && confirmed.value.type === "create_order") {
      expect(confirmed.value.result.order.discountPaise).toBe(
        prepared.value.preview.discountPaise,
      );
    }
  });

  it("changing the discount on a later prepare_order call (before confirming) replaces what confirm persists", async () => {
    const conversationId = await newConversationId();

    const firstPreview = await preparePendingOrder(conversationId, {
      customerId: abcInteriorsId,
      items: [{ productId: chairAId, quantity: 1 }],
      discountBps: 1_000, // 10%
    });
    expect(firstPreview.ok).toBe(true);
    if (!firstPreview.ok) return;

    // Same items, discount changed — proves discount is freely resettable
    // per call, not sticky to the conversation or any customer.
    const secondPreview = await preparePendingOrder(conversationId, {
      customerId: abcInteriorsId,
      items: [{ productId: chairAId, quantity: 1 }],
      discountBps: 0,
    });
    expect(secondPreview.ok).toBe(true);
    if (!secondPreview.ok) return;
    expect(secondPreview.value.preview.discountPaise).toBe(0);
    expect(secondPreview.value.preview.discountPaise).not.toBe(
      firstPreview.value.preview.discountPaise,
    );

    const confirmed = await confirmPendingAction(conversationId);
    expect(confirmed.ok).toBe(true);
    if (confirmed.ok && confirmed.value.type === "create_order") {
      expect(confirmed.value.result.order.discountPaise).toBe(0);
    }
  });
});

// One full concurrent round trip per pending-action type — create_order is
// covered in depth above; these two cover generate_invoice/create_customer
// so all three types are proven safe under concurrent confirmation, not
// just orders. (Discount is not its own pending-action type — see ADR-0009.)
describe("confirmPendingAction — one round trip per remaining type", () => {
  it("generate_invoice: two concurrent confirms produce exactly one invoice", async () => {
    const orderConversationId = await newConversationId();
    const preparedOrder = await preparePendingOrder(orderConversationId, {
      customerId: abcInteriorsId,
      items: [{ productId: chairAId, quantity: 1 }],
    });
    expect(preparedOrder.ok).toBe(true);
    const orderConfirmed = await confirmPendingAction(orderConversationId);
    expect(orderConfirmed.ok).toBe(true);

    const preparedInvoice =
      await preparePendingInvoiceForLastOrder(orderConversationId);
    expect(preparedInvoice.ok).toBe(true);

    const [r1, r2] = await Promise.all([
      confirmPendingAction(orderConversationId),
      confirmPendingAction(orderConversationId),
    ]);

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    if (
      r1.ok &&
      r2.ok &&
      r1.value.type === "generate_invoice" &&
      r2.value.type === "generate_invoice"
    ) {
      expect(r1.value.result.id).toBe(r2.value.result.id);
    }
  });

  // Unlike the other three types, create_customer's concurrent case is NOT
  // guaranteed symmetric: customerService.createCustomer's own race handling
  // (a pre-existing, deliberate decision from ADR-0006, unchanged by V4)
  // always reports a normalized-name collision as CUSTOMER_ALREADY_EXISTS —
  // an error — never silently absorbed as success for the caller that loses
  // an actual DB-level race, since there is no shared idempotency key that
  // would make two create_customer calls "the same request" the way an
  // order/invoice/discount's key does. Depending on exact timing, the two
  // Promise.all calls either genuinely race at the DB (one succeeds, one
  // gets CUSTOMER_ALREADY_EXISTS) or don't overlap enough for that and the
  // second instead lands on confirmPendingAction's "already executed ->
  // re-fetch" branch (both succeed, identical customer) — either outcome is
  // correct and safe; a duplicate customer or any other error is not. This
  // test asserts the one invariant guaranteed regardless of timing: exactly
  // one customer row exists afterward, and every result is either that
  // customer or CUSTOMER_ALREADY_EXISTS, never anything else.
  it("create_customer: two concurrent confirms create exactly one customer, safely either way", async () => {
    const conversationId = await newConversationId();
    const name = `Concurrent New Customer ${conversationId}`;
    const prepared = await preparePendingCustomer(conversationId, {
      name,
      phone: "+91-90000-00094",
      billingAddress: "7 Test Lane, Testville, TS 000000 (demo)",
    });
    expect(prepared.ok).toBe(true);

    const [r1, r2] = await Promise.all([
      confirmPendingAction(conversationId),
      confirmPendingAction(conversationId),
    ]);

    for (const result of [r1, r2]) {
      if (!result.ok) {
        expect(result.error.code).toBe("CUSTOMER_ALREADY_EXISTS");
      }
    }

    const rows = await db
      .select()
      .from(customers)
      .where(eq(customers.normalizedName, name.toLowerCase()));
    expect(rows).toHaveLength(1);

    await db.delete(customers).where(eq(customers.id, rows[0].id));
  });
});
