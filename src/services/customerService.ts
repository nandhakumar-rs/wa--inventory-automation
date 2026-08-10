import { db } from "@/db/client";
import * as customerRepository from "@/db/repositories/customerRepository";
import type { Customer } from "@/db/repositories/customerRepository";
import { pickSingleCandidate, type Result } from "@/domain/errors";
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
