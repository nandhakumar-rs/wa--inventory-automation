import { randomBytes } from "node:crypto";

import { db, type DbClient, type Transaction } from "@/db/client";
import { isUniqueConstraintViolation } from "@/db/pgErrors";
import * as customerRepository from "@/db/repositories/customerRepository";
import type { Customer } from "@/db/repositories/customerRepository";
import * as invoiceRepository from "@/db/repositories/invoiceRepository";
import type { Invoice } from "@/db/repositories/invoiceRepository";
import * as orderRepository from "@/db/repositories/orderRepository";
import type { Order } from "@/db/repositories/orderRepository";
import { err, ok, type Result } from "@/domain/errors";

export type PreparedInvoice = {
  order: Order;
  customer: Customer;
};

// Runs inside either db or a transaction handle, mirroring
// orderService.buildPreparedOrder. Kept parameterized over DbClient for
// consistency and so a future read-only invoice preview could reuse it
// without rework, even though V2 has no such preview requirement.
export async function buildPreparedInvoice(
  client: DbClient,
  orderId: string,
): Promise<Result<PreparedInvoice>> {
  const order = await orderRepository.findById(client, orderId);
  if (!order) {
    return err("ORDER_NOT_FOUND", "No order was found for the given id.", {
      orderId,
    });
  }
  // No status check: orders.status has exactly one possible value
  // ("confirmed") today — see ADR-0003. Revisit if the enum grows.

  const customer = await customerRepository.findById(client, order.customerId);
  if (!customer) {
    // Unreachable via any normal business path: orders.customerId is a
    // NOT NULL FK to customers.id, so Postgres itself refuses to create an
    // order referencing a missing customer. A genuine data-integrity
    // failure, not a caller-triggerable DomainError.
    throw new Error(
      `Data integrity violation: order ${order.id} references missing customer ${order.customerId}`,
    );
  }

  return ok({ order, customer });
}

// Read-only lookup by the invoice's own id (distinct from findByOrderId,
// which is keyed on the order it belongs to, and findByPdfToken, which
// backs the public PDF route only). Used by the get_invoice agent tool (V3).
export async function getInvoice(invoiceId: string): Promise<Result<Invoice>> {
  const invoice = await invoiceRepository.findById(db, invoiceId);
  if (!invoice) {
    return err("INVOICE_NOT_FOUND", "No invoice was found for the given id.", {
      invoiceId,
    });
  }

  return ok(invoice);
}

// Dashboard invoice-list read (V5) — most recent first.
export async function listInvoices() {
  return invoiceRepository.listAll(db);
}

// Internal signal used to unwind db.transaction() on an expected domain
// failure without letting a real exception escape createInvoice's public
// Result-based signature. See ADR-0003.
class ValidationAbort extends Error {
  constructor(
    readonly result: Extract<Result<PreparedInvoice>, { ok: false }>,
  ) {
    super("validation_abort");
  }
}

const INVOICE_ORDER_ID_CONSTRAINT = "invoices_order_id_idx";

// 192 bits of entropy, URL-safe, no padding — deliberately not the
// invoice's own uuid id, so the public token stays decoupled from the
// internal primary-key format.
function generatePdfToken(): string {
  return randomBytes(24).toString("base64url");
}

// Idempotent, transactional invoice creation. Internal only — not exposed
// to any route or agent before V4's confirmation flow exists (PRD V2 is
// creation + PDF retrieval only). orderId is itself the natural idempotency
// key (invoices_order_id_idx already enforces at most one invoice per
// order) — unlike createOrder, there is no separate idempotencyKey
// parameter.
export async function createInvoice(orderId: string): Promise<Result<Invoice>> {
  const existing = await invoiceRepository.findByOrderId(db, orderId);
  if (existing) {
    return ok(existing);
  }

  try {
    const created = await db.transaction(async (tx: Transaction) => {
      const prepared = await buildPreparedInvoice(tx, orderId);
      if (!prepared.ok) {
        throw new ValidationAbort(prepared);
      }

      const invoiceNumber = await invoiceRepository.nextInvoiceNumber(tx);
      const pdfToken = generatePdfToken();

      return invoiceRepository.insertInvoice(tx, {
        invoiceNumber,
        orderId: prepared.value.order.id,
        customerSnapshot: {
          name: prepared.value.customer.name,
          phone: prepared.value.customer.phone,
          billingAddress: prepared.value.customer.billingAddress,
        },
        subtotalPaise: prepared.value.order.subtotalPaise,
        discountPaise: prepared.value.order.discountPaise,
        taxPaise: prepared.value.order.taxPaise,
        totalPaise: prepared.value.order.totalPaise,
        pdfToken,
      });
    });

    return ok(created);
  } catch (error) {
    if (error instanceof ValidationAbort) {
      return error.result;
    }

    // A concurrent call won the race on the same orderId between our
    // pre-check and this transaction's insert — refetch and return its
    // result instead of surfacing the constraint violation. Anything else
    // (wrong constraint, other error code) is a genuine infrastructure
    // failure and must propagate, not be silently treated as safe. See
    // db/pgErrors.ts for why this can't just check `instanceof
    // postgres.PostgresError` directly.
    if (isUniqueConstraintViolation(error, INVOICE_ORDER_ID_CONSTRAINT)) {
      const winner = await invoiceRepository.findByOrderId(db, orderId);
      if (winner) {
        return ok(winner);
      }
    }

    throw error;
  }
}
