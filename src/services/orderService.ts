import postgres from "postgres";
import { z } from "zod";

import { db, type DbClient, type Transaction } from "@/db/client";
import * as customerRepository from "@/db/repositories/customerRepository";
import type { Customer } from "@/db/repositories/customerRepository";
import * as orderRepository from "@/db/repositories/orderRepository";
import type { OrderWithItems } from "@/db/repositories/orderRepository";
import * as productRepository from "@/db/repositories/productRepository";
import { calculateLineAmounts, calculateOrderTotals } from "@/domain/money";
import { err, ok, type Result } from "@/domain/errors";

// Deliberately no price/tax field on the item shape at all, so "never allow
// the model to supply or override database pricing" holds by construction.
const prepareOrderInputSchema = z.object({
  customerId: z.string().min(1),
  items: z.array(
    z.object({
      productId: z.string().min(1),
      quantity: z.number(),
    }),
  ),
});

export type PrepareOrderInput = z.infer<typeof prepareOrderInputSchema>;

export type PreparedOrderLine = {
  productId: string;
  skuSnapshot: string;
  nameSnapshot: string;
  quantity: number;
  unitPricePaise: number;
  taxRateBps: number;
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
};

export type PreparedOrder = {
  customer: Customer;
  items: PreparedOrderLine[];
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
};

// Runs the same validation/calculation logic whether `client` is the plain
// db (a read-only preview) or a transaction handle (Step 4, closing the gap
// between validating reads and the write). A malformed shape (wrong types)
// throws — that indicates a caller/programming bug, not an expected business
// outcome; every condition a well-formed request can legitimately hit
// (missing customer/product, inactive product, bad quantity, duplicate or
// empty items) returns a structured Result instead.
export async function buildPreparedOrder(
  client: DbClient,
  rawInput: PrepareOrderInput,
): Promise<Result<PreparedOrder>> {
  const input = prepareOrderInputSchema.parse(rawInput);

  if (input.items.length === 0) {
    return err("EMPTY_ORDER_ITEMS", "An order must contain at least one item.");
  }

  // Duplicate product lines are genuine ambiguity (merge the quantities, or
  // is this a mistake?), not something to silently guess at — write nothing
  // and surface every quantity seen so a future clarification step (V3/V4)
  // can ask the human, rather than V1 deciding on their behalf.
  const quantitiesByProductId = new Map<string, number[]>();
  for (const item of input.items) {
    const seen = quantitiesByProductId.get(item.productId);
    if (seen) {
      seen.push(item.quantity);
    } else {
      quantitiesByProductId.set(item.productId, [item.quantity]);
    }
  }
  for (const [productId, quantities] of quantitiesByProductId) {
    if (quantities.length > 1) {
      return err(
        "DUPLICATE_LINE_ITEM",
        "The same product appears more than once in this order.",
        {
          productId,
          quantities,
        },
      );
    }
  }

  const customer = await customerRepository.findById(client, input.customerId);
  if (!customer) {
    return err(
      "CUSTOMER_NOT_FOUND",
      "No customer was found for the given id.",
      {
        customerId: input.customerId,
      },
    );
  }

  const productIds = input.items.map((item) => item.productId);
  const foundProducts = await productRepository.findManyByIds(
    client,
    productIds,
  );
  const productsById = new Map(
    foundProducts.map((product) => [product.id, product]),
  );

  for (const item of input.items) {
    if (!productsById.has(item.productId)) {
      return err(
        "PRODUCT_NOT_FOUND",
        "No product was found for the given id.",
        {
          productId: item.productId,
        },
      );
    }
  }

  for (const item of input.items) {
    const product = productsById.get(item.productId);
    if (product && !product.active) {
      return err("PRODUCT_INACTIVE", "This product is no longer active.", {
        productId: item.productId,
      });
    }
  }

  for (const item of input.items) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      return err("INVALID_QUANTITY", "Quantity must be a positive integer.", {
        productId: item.productId,
        quantity: item.quantity,
      });
    }
  }

  const items: PreparedOrderLine[] = input.items.map((item) => {
    // Presence already confirmed above.
    const product = productsById.get(item.productId)!;
    const amounts = calculateLineAmounts({
      unitPricePaise: product.unitPricePaise,
      quantity: item.quantity,
      taxRateBps: product.taxRateBps,
    });

    return {
      productId: product.id,
      skuSnapshot: product.sku,
      nameSnapshot: product.name,
      quantity: item.quantity,
      unitPricePaise: product.unitPricePaise,
      taxRateBps: product.taxRateBps,
      ...amounts,
    };
  });

  const totals = calculateOrderTotals(items);

  return ok({ customer, items, ...totals });
}

export async function prepareOrder(
  input: PrepareOrderInput,
): Promise<Result<PreparedOrder>> {
  return buildPreparedOrder(db, input);
}

// Internal signal used to unwind db.transaction() on an expected domain
// failure without letting a real exception escape createOrder's public
// Result-based signature. See ADR-0002.
class ValidationAbort extends Error {
  constructor(readonly result: Extract<Result<PreparedOrder>, { ok: false }>) {
    super("validation_abort");
  }
}

const IDEMPOTENCY_KEY_CONSTRAINT = "orders_idempotency_key_idx";

// Idempotent, transactional order creation. Internal only — not exposed to
// any route or agent before V4's confirmation flow exists (PRD V1 step 4).
export async function createOrder(
  input: PrepareOrderInput,
  idempotencyKey: string,
): Promise<Result<OrderWithItems>> {
  const existing = await orderRepository.findByIdempotencyKey(
    db,
    idempotencyKey,
  );
  if (existing) {
    return ok(existing);
  }

  try {
    const created = await db.transaction(async (tx: Transaction) => {
      const prepared = await buildPreparedOrder(tx, input);
      if (!prepared.ok) {
        throw new ValidationAbort(prepared);
      }

      const orderNumber = await orderRepository.nextOrderNumber(tx);

      return orderRepository.insertOrderWithItems(tx, {
        orderNumber,
        customerId: prepared.value.customer.id,
        idempotencyKey,
        subtotalPaise: prepared.value.subtotalPaise,
        taxPaise: prepared.value.taxPaise,
        totalPaise: prepared.value.totalPaise,
        items: prepared.value.items.map((item) => ({
          productId: item.productId,
          skuSnapshot: item.skuSnapshot,
          nameSnapshot: item.nameSnapshot,
          quantity: item.quantity,
          unitPricePaise: item.unitPricePaise,
          taxRateBps: item.taxRateBps,
          subtotalPaise: item.subtotalPaise,
          taxPaise: item.taxPaise,
          totalPaise: item.totalPaise,
        })),
      });
    });

    return ok(created);
  } catch (error) {
    if (error instanceof ValidationAbort) {
      return error.result;
    }

    // A concurrent call won the race on the same idempotency key between our
    // pre-check and this transaction's insert — refetch and return its
    // result instead of surfacing the constraint violation. Anything else
    // (wrong constraint, other error code) is a genuine infrastructure
    // failure and must propagate, not be silently treated as safe.
    if (
      error instanceof postgres.PostgresError &&
      error.code === "23505" &&
      error.constraint_name === IDEMPOTENCY_KEY_CONSTRAINT
    ) {
      const winner = await orderRepository.findByIdempotencyKey(
        db,
        idempotencyKey,
      );
      if (winner) {
        return ok(winner);
      }
    }

    throw error;
  }
}
