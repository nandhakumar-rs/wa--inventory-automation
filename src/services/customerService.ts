import { z } from "zod";

import { db } from "@/db/client";
import { isUniqueConstraintViolation } from "@/db/pgErrors";
import * as customerRepository from "@/db/repositories/customerRepository";
import type { Customer } from "@/db/repositories/customerRepository";
import { err, ok, pickSingleCandidate, type Result } from "@/domain/errors";
import { normalizeName } from "@/lib/normalize";

export type { Customer };

export async function listCustomers() {
  return customerRepository.listAll(db);
}

export type CustomerSearchResult =
  { status: "not_found" } | { status: "found"; candidates: Customer[] };

export async function searchCustomers(
  query: string,
): Promise<CustomerSearchResult> {
  const candidates = await customerRepository.searchByNormalizedName(
    db,
    normalizeName(query),
  );

  if (candidates.length === 0) {
    return { status: "not_found" };
  }

  return { status: "found", candidates };
}

export async function resolveCustomer(
  query: string,
): Promise<Result<Customer>> {
  const candidates = await customerRepository.searchByNormalizedName(
    db,
    normalizeName(query),
  );
  return pickSingleCandidate(
    candidates,
    "CUSTOMER_NOT_FOUND",
    "CUSTOMER_AMBIGUOUS",
  );
}

const customerInputSchema = z.object({
  name: z.string().min(1),
  phone: z.string().min(1),
  billingAddress: z.string().min(1),
});

export type CustomerInput = z.infer<typeof customerInputSchema>;

export type ProposedCustomer = {
  name: string;
  normalizedName: string;
  phone: string;
  billingAddress: string;
};

const CUSTOMER_NORMALIZED_NAME_CONSTRAINT = "customers_normalized_name_idx";

// Read-only preview — validates and checks for an existing customer with
// the same normalized name, but never writes. Called by
// pendingActionService.preparePendingCustomer, which persists the
// PendingAction confirm_pending_action later acts on (ADR-0008).
export async function proposeCustomer(
  rawInput: CustomerInput,
): Promise<Result<ProposedCustomer>> {
  const input = customerInputSchema.parse(rawInput);
  const normalizedName = normalizeName(input.name);

  const existing = await customerRepository.findByNormalizedName(
    db,
    normalizedName,
  );
  if (existing) {
    return err(
      "CUSTOMER_ALREADY_EXISTS",
      "A customer with this name already exists.",
      { customerId: existing.id, name: existing.name },
    );
  }

  return ok({
    name: input.name,
    normalizedName,
    phone: input.phone,
    billingAddress: input.billingAddress,
  });
}

// Write. Like createOrder/createInvoice, only reachable from agent-facing
// code through pendingActionService.confirmPendingAction — never called
// directly by a tool. See ADR-0008 (which superseded ADR-0006's earlier,
// prompt-only-gated version of this same write).
export async function createCustomer(
  rawInput: CustomerInput,
): Promise<Result<Customer>> {
  const input = customerInputSchema.parse(rawInput);
  const normalizedName = normalizeName(input.name);

  const existing = await customerRepository.findByNormalizedName(
    db,
    normalizedName,
  );
  if (existing) {
    return err(
      "CUSTOMER_ALREADY_EXISTS",
      "A customer with this name already exists.",
      { customerId: existing.id, name: existing.name },
    );
  }

  try {
    const created = await customerRepository.insertCustomer(db, {
      name: input.name,
      normalizedName,
      phone: input.phone,
      billingAddress: input.billingAddress,
    });
    return ok(created);
  } catch (error) {
    // A concurrent call created a customer with the same normalized name
    // between our pre-check and this insert. Unlike order/invoice
    // idempotency, there is no shared key linking two create_customer calls
    // as "the same request" — a name collision is always reported as
    // CUSTOMER_ALREADY_EXISTS (an error), never silently treated as
    // success, even for the caller that lost the race. Anything else (wrong
    // constraint, other error code) is a genuine infrastructure failure and
    // must propagate, not be silently treated as safe. See db/pgErrors.ts
    // for why this can't just check `instanceof postgres.PostgresError`
    // directly.
    if (
      isUniqueConstraintViolation(error, CUSTOMER_NORMALIZED_NAME_CONSTRAINT)
    ) {
      const winner = await customerRepository.findByNormalizedName(
        db,
        normalizedName,
      );
      if (winner) {
        return err(
          "CUSTOMER_ALREADY_EXISTS",
          "A customer with this name already exists.",
          { customerId: winner.id, name: winner.name },
        );
      }
    }

    throw error;
  }
}

const MAX_DISCOUNT_BPS = 10_000; // 100%

const applyDiscountInputSchema = z.object({
  customerId: z.string().min(1),
  discountBps: z.number(),
});

export type ApplyDiscountInput = z.infer<typeof applyDiscountInputSchema>;

export type ProposedDiscount = {
  customer: Customer;
  discountBps: number;
};

function validateDiscountBps(discountBps: number): Result<number> {
  if (
    !Number.isInteger(discountBps) ||
    discountBps < 0 ||
    discountBps > MAX_DISCOUNT_BPS
  ) {
    return err(
      "INVALID_DISCOUNT",
      "Discount must be an integer between 0 and 10,000 basis points (0-100%).",
      { discountBps },
    );
  }
  return ok(discountBps);
}

// Read-only preview — validates and resolves the customer, but never
// writes. Called by pendingActionService.preparePendingDiscount, which
// persists the PendingAction confirm_pending_action later acts on (ADR-0008).
export async function proposeDiscount(
  rawInput: ApplyDiscountInput,
): Promise<Result<ProposedDiscount>> {
  const input = applyDiscountInputSchema.parse(rawInput);

  const validated = validateDiscountBps(input.discountBps);
  if (!validated.ok) {
    return validated;
  }

  const customer = await customerRepository.findById(db, input.customerId);
  if (!customer) {
    return err(
      "CUSTOMER_NOT_FOUND",
      "No customer was found for the given id.",
      { customerId: input.customerId },
    );
  }

  return ok({ customer, discountBps: validated.value });
}

// Write — like createCustomer, only reachable from agent-facing code
// through pendingActionService.confirmPendingAction. See ADR-0008.
export async function applyDiscount(
  rawInput: ApplyDiscountInput,
): Promise<Result<Customer>> {
  const input = applyDiscountInputSchema.parse(rawInput);

  const validated = validateDiscountBps(input.discountBps);
  if (!validated.ok) {
    return validated;
  }

  const updated = await customerRepository.updateDiscount(
    db,
    input.customerId,
    validated.value,
  );
  if (!updated) {
    return err(
      "CUSTOMER_NOT_FOUND",
      "No customer was found for the given id.",
      { customerId: input.customerId },
    );
  }

  return ok(updated);
}
