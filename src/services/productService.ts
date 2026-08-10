import { db } from "@/db/client";
import * as productRepository from "@/db/repositories/productRepository";
import type { Product } from "@/db/repositories/productRepository";
import { pickSingleCandidate, type Result } from "@/domain/errors";
import { normalizeName } from "@/lib/normalize";

export type { Product };

export async function listProducts() {
  return productRepository.listAll(db);
}

export type ProductSearchResult =
  { status: "not_found" } | { status: "found"; candidates: Product[] };

export async function searchProducts(
  query: string,
): Promise<ProductSearchResult> {
  const candidates = await productRepository.searchActive(
    db,
    query.trim(),
    normalizeName(query),
  );

  if (candidates.length === 0) {
    return { status: "not_found" };
  }

  return { status: "found", candidates };
}

export async function resolveProduct(query: string): Promise<Result<Product>> {
  const candidates = await productRepository.searchActive(
    db,
    query.trim(),
    normalizeName(query),
  );
  return pickSingleCandidate(
    candidates,
    "PRODUCT_NOT_FOUND",
    "PRODUCT_AMBIGUOUS",
  );
}
