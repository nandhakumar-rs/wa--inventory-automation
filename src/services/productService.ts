import { db } from "@/db/client";
import * as productRepository from "@/db/repositories/productRepository";
import type { Product } from "@/db/repositories/productRepository";
import { err, ok, pickSingleCandidate, type Result } from "@/domain/errors";
import { normalizeName } from "@/lib/normalize";

export type { Product };

export async function listProducts() {
  return productRepository.listAll(db);
}

// Active-only — distinct from listProducts (which is unfiltered, used
// elsewhere for admin-style views). Used by the list_products agent tool
// (V3), which must never surface unorderable/discontinued products.
export async function listActiveProducts() {
  return productRepository.listActive(db);
}

// Read-only lookup by the product's own id — deliberately NOT filtered by
// active (unlike search), since "is this discontinued?" is itself a valid
// thing to ask about a specific, already-identified product. Used by the
// get_product agent tool.
export async function getProduct(productId: string): Promise<Result<Product>> {
  const product = await productRepository.findById(db, productId);
  if (!product) {
    return err("PRODUCT_NOT_FOUND", "No product was found for the given id.", {
      productId,
    });
  }

  return ok(product);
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
