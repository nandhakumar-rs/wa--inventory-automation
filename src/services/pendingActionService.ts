import { randomUUID } from "node:crypto";

import { z } from "zod";

import { db } from "@/db/client";
import * as customerRepository from "@/db/repositories/customerRepository";
import type { Customer } from "@/db/repositories/customerRepository";
import * as invoiceRepository from "@/db/repositories/invoiceRepository";
import type { Invoice } from "@/db/repositories/invoiceRepository";
import * as orderRepository from "@/db/repositories/orderRepository";
import type { OrderWithItems } from "@/db/repositories/orderRepository";
import * as pendingActionRepository from "@/db/repositories/pendingActionRepository";
import type { PendingAction } from "@/db/repositories/pendingActionRepository";
import { err, ok, type Result } from "@/domain/errors";
import { normalizeName } from "@/lib/normalize";
import {
  createCustomer,
  proposeCustomer,
  type CustomerInput,
  type ProposedCustomer,
} from "@/services/customerService";
import {
  createInvoice,
  buildPreparedInvoice,
  type PreparedInvoice,
} from "@/services/invoiceService";
import {
  buildPreparedOrder,
  createOrder,
  type PrepareOrderInput,
  type PreparedOrder,
} from "@/services/orderService";

// Invented, documented constant — same value used for the conversation-level
// idle-timeout rollover (see conversationService.ts), applied consistently
// rather than inventing a second one. See ADR-0008.
export const PENDING_ACTION_TTL_MS = 15 * 60 * 1000;

// ---- versioned per-type payload schemas ----
// A `version` field on every payload means a future shape change can't
// silently misread an in-flight row — see PRD §11's "Validated, versioned
// JSON required to execute the action."

const createOrderPayloadSchema = z.object({
  version: z.literal(1),
  customerId: z.uuid(),
  items: z.array(z.object({ productId: z.uuid(), quantity: z.number() })),
  // The exact discount shown in the prepare_order preview — persisted so a
  // later confirm writes precisely what was previewed, not a re-defaulted
  // value. See ADR-0009.
  discountBps: z.number(),
});

const generateInvoicePayloadSchema = z.object({
  version: z.literal(1),
  orderId: z.uuid(),
});

const createCustomerPayloadSchema = z.object({
  version: z.literal(1),
  name: z.string().min(1),
  phone: z.string().min(1),
  billingAddress: z.string().min(1),
});

type PreparedPendingAction<TPreview> = {
  pendingActionId: string;
  preview: TPreview;
};

async function insertPending(
  conversationId: string,
  type: PendingAction["type"],
  payload: Record<string, unknown>,
): Promise<PendingAction> {
  return pendingActionRepository.insert(db, {
    conversationId,
    type,
    payload,
    idempotencyKey: randomUUID(),
    expiresAt: new Date(Date.now() + PENDING_ACTION_TTL_MS),
  });
}

// Each prepare* function re-validates through the exact same read-only
// preview logic the corresponding tool already used pre-V4 (buildPreparedOrder,
// buildPreparedInvoice, proposeCustomer) — no duplicated validation, and the
// preview returned here is the same preview shown to the user. Never writes.

export async function preparePendingOrder(
  conversationId: string,
  input: PrepareOrderInput,
): Promise<Result<PreparedPendingAction<PreparedOrder>>> {
  const prepared = await buildPreparedOrder(db, input);
  if (!prepared.ok) {
    return prepared;
  }

  const payload = createOrderPayloadSchema.parse({
    version: 1,
    customerId: input.customerId,
    items: input.items,
    discountBps: input.discountBps ?? 0,
  });
  const row = await insertPending(conversationId, "create_order", payload);
  return ok({ pendingActionId: row.id, preview: prepared.value });
}

export async function preparePendingInvoice(
  conversationId: string,
  orderId: string,
): Promise<Result<PreparedPendingAction<PreparedInvoice>>> {
  const prepared = await buildPreparedInvoice(db, orderId);
  if (!prepared.ok) {
    return prepared;
  }

  const payload = generateInvoicePayloadSchema.parse({ version: 1, orderId });
  const row = await insertPending(conversationId, "generate_invoice", payload);
  return ok({ pendingActionId: row.id, preview: prepared.value });
}

// Same no-id principle as confirm/cancel_pending_action: the model never
// supplies orderId. Instead this resolves "the order this conversation most
// recently confirmed" via the create_order pending action's own
// idempotencyKey (the same key createOrder used to write it), so a plain
// "generate an invoice" after an order is confirmed needs no id lookup at
// all — see ADR-0008's no-id-argument decision, extended to this case.
export async function preparePendingInvoiceForLastOrder(
  conversationId: string,
): Promise<Result<PreparedPendingAction<PreparedInvoice>>> {
  const lastOrderAction =
    await pendingActionRepository.findLatestExecutedByType(
      db,
      conversationId,
      "create_order",
    );
  if (!lastOrderAction) {
    return err(
      "ORDER_NOT_FOUND",
      "No confirmed order was found in this conversation to generate an invoice for.",
    );
  }

  const order = await orderRepository.findByIdempotencyKey(
    db,
    lastOrderAction.idempotencyKey,
  );
  if (!order) {
    // Unreachable via any normal business path: this pending action can
    // only have reached 'executed' via a successful createOrder call using
    // this exact idempotencyKey. A genuine data-integrity failure, not a
    // caller-triggerable DomainError — see invoiceService.buildPreparedInvoice
    // for the same pattern on a missing customer FK.
    throw new Error(
      `Data integrity violation: executed create_order pending action ${lastOrderAction.id} has no matching order`,
    );
  }

  return preparePendingInvoice(conversationId, order.order.id);
}

// Previews an invoice for any existing order, identified by its
// human-readable number. Needed because an order confirmed in an earlier
// conversation is unreachable via preparePendingInvoiceForLastOrder — the
// agent could offer to generate an invoice for it and then be unable to.
// Still goes through the same pending-action confirmation as every other
// write; nothing is created until confirm_pending_action runs.
export async function preparePendingInvoiceForOrderNumber(
  conversationId: string,
  orderNumber: string,
): Promise<Result<PreparedPendingAction<PreparedInvoice>>> {
  const order = await orderRepository.findByOrderNumber(
    db,
    orderNumber.trim().toUpperCase(),
  );
  if (!order) {
    return err("ORDER_NOT_FOUND", "No order was found with that number.", {
      orderNumber,
    });
  }

  return preparePendingInvoice(conversationId, order.id);
}

export async function preparePendingCustomer(
  conversationId: string,
  input: CustomerInput,
): Promise<Result<PreparedPendingAction<ProposedCustomer>>> {
  const prepared = await proposeCustomer(input);
  if (!prepared.ok) {
    return prepared;
  }

  const payload = createCustomerPayloadSchema.parse({ version: 1, ...input });
  const row = await insertPending(conversationId, "create_customer", payload);
  return ok({ pendingActionId: row.id, preview: prepared.value });
}

// Resolves the single row a plain "yes"/"no" reply should act on: the most
// recently created pending_action for this conversation, of any status.
// Maps a stale/consumed row to the correct PRD error code instead of
// collapsing everything into "not found":
//  - never proposed anything at all -> PENDING_ACTION_NOT_FOUND
//  - the latest row was already cancelled -> PENDING_ACTION_NOT_FOUND (there
//    is, correctly, nothing left to act on)
//  - the latest row is 'pending' but its TTL has passed -> lazily mark it
//    'expired' and return PENDING_ACTION_EXPIRED
//  - the latest row is already 'expired' -> PENDING_ACTION_EXPIRED
//  - otherwise ('pending' and not expired, or already 'executed') -> ok,
//    caller (confirm/cancel) decides what "executed" means for its own case
async function resolveActionable(
  conversationId: string,
): Promise<Result<PendingAction>> {
  const pending = await pendingActionRepository.findLatest(db, conversationId);
  if (!pending || pending.status === "cancelled") {
    return err(
      "PENDING_ACTION_NOT_FOUND",
      "There is no pending action to act on.",
    );
  }

  if (pending.status === "expired") {
    return err("PENDING_ACTION_EXPIRED", "This pending action has expired.");
  }

  if (
    pending.status === "pending" &&
    pending.expiresAt.getTime() < Date.now()
  ) {
    await pendingActionRepository.updateStatus(db, pending.id, "expired");
    return err("PENDING_ACTION_EXPIRED", "This pending action has expired.");
  }

  return ok(pending);
}

// Read-only view of "is something awaiting confirmation right now". Unlike
// resolveActionable it never mutates — no lazy expiry flip — because it is
// called on the presentation path after every turn, where a side effect
// would be wrong. Used to show the true pending state to the user even when
// the model's own reply contradicts it (ADR-0012).
export async function findOpenPendingAction(
  conversationId: string,
): Promise<{ type: PendingAction["type"] } | null> {
  const pending = await pendingActionRepository.findLatest(db, conversationId);
  if (
    !pending ||
    pending.status !== "pending" ||
    pending.expiresAt.getTime() <= Date.now()
  ) {
    return null;
  }

  return { type: pending.type };
}

async function markExecutedOnce(pending: PendingAction): Promise<void> {
  if (pending.status !== "executed") {
    await pendingActionRepository.updateStatus(
      db,
      pending.id,
      "executed",
      new Date(),
    );
  }
}

export type ConfirmedPendingAction =
  | { type: "create_order"; result: OrderWithItems }
  | { type: "generate_invoice"; result: Invoice }
  | { type: "create_customer"; result: Customer };

// The only place any of the three deterministic writes (createOrder,
// createInvoice, createCustomer) get called from the agent side. Confirming
// twice is safe by construction for create_order/generate_invoice — each
// already has its own idempotent replay (idempotencyKey, orderId's own
// uniqueness — see ADR-0002, ADR-0003). create_customer is the one
// exception: its INSERT has no natural idempotency key, so a second call
// would surface CUSTOMER_ALREADY_EXISTS instead of gracefully returning the
// same customer — handled below by re-fetching instead of re-inserting when
// this pending action is already 'executed'.
export async function confirmPendingAction(
  conversationId: string,
): Promise<Result<ConfirmedPendingAction>> {
  const resolved = await resolveActionable(conversationId);
  if (!resolved.ok) {
    return resolved;
  }
  const pending = resolved.value;

  switch (pending.type) {
    case "create_order": {
      const payload = createOrderPayloadSchema.parse(pending.payload);
      const result = await createOrder(
        {
          customerId: payload.customerId,
          items: payload.items,
          discountBps: payload.discountBps,
        },
        pending.idempotencyKey,
      );
      if (!result.ok) {
        return result;
      }
      await markExecutedOnce(pending);
      return ok({ type: "create_order", result: result.value });
    }
    case "generate_invoice": {
      const payload = generateInvoicePayloadSchema.parse(pending.payload);
      const result = await createInvoice(payload.orderId);
      if (!result.ok) {
        return result;
      }
      await markExecutedOnce(pending);
      return ok({ type: "generate_invoice", result: result.value });
    }
    case "create_customer": {
      const payload = createCustomerPayloadSchema.parse(pending.payload);
      if (pending.status === "executed") {
        const existing = await customerRepository.findByNormalizedName(
          db,
          normalizeName(payload.name),
        );
        if (existing) {
          return ok({ type: "create_customer", result: existing });
        }
        // Defensive fallback only — should be unreachable in practice, since
        // this pending action can't have reached 'executed' without a
        // successful createCustomer call that inserted exactly this row.
      }
      const result = await createCustomer({
        name: payload.name,
        phone: payload.phone,
        billingAddress: payload.billingAddress,
      });
      if (!result.ok) {
        return result;
      }
      await markExecutedOnce(pending);
      return ok({ type: "create_customer", result: result.value });
    }
    default: {
      const exhaustiveCheck: never = pending.type;
      throw new Error(`Unhandled pending action type: ${exhaustiveCheck}`);
    }
  }
}

// Read-only lookup of the invoice this conversation most recently had
// generated, resolved the same no-id way as preparePendingInvoiceForLastOrder.
// Used by the WhatsApp adapter to attach the PDF as a document after an
// invoice is confirmed — the adapter needs the pdfToken, which the confirm
// tool's model-facing output deliberately does not expose.
export async function findLatestInvoiceForConversation(
  conversationId: string,
): Promise<Invoice | null> {
  const lastInvoiceAction =
    await pendingActionRepository.findLatestExecutedByType(
      db,
      conversationId,
      "generate_invoice",
    );
  if (!lastInvoiceAction) {
    return null;
  }

  const payload = generateInvoicePayloadSchema.parse(lastInvoiceAction.payload);
  return invoiceRepository.findByOrderId(db, payload.orderId);
}

// Cancelling something already executed is rejected (you can't cancel a
// completed write) — everything else (still pending, or already cancelled/
// expired) resolves to 'cancelled'/a harmless no-op.
export async function cancelPendingAction(
  conversationId: string,
): Promise<Result<void>> {
  const resolved = await resolveActionable(conversationId);
  if (!resolved.ok) {
    return resolved;
  }
  const pending = resolved.value;

  if (pending.status === "executed") {
    return err(
      "PENDING_ACTION_ALREADY_EXECUTED",
      "This action has already been completed and cannot be cancelled.",
    );
  }

  await pendingActionRepository.updateStatus(db, pending.id, "cancelled");
  return ok(undefined);
}
