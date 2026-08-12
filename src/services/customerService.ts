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
