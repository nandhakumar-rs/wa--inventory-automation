import { z } from "zod";

import { db, type DbClient, type Transaction } from "@/db/client";
import { isUniqueConstraintViolation } from "@/db/pgErrors";
import * as customerRepository from "@/db/repositories/customerRepository";
import type { Customer } from "@/db/repositories/customerRepository";
import * as orderRepository from "@/db/repositories/orderRepository";
import type { OrderWithItems } from "@/db/repositories/orderRepository";
import * as productRepository from "@/db/repositories/productRepository";
import { calculateLineAmounts, calculateOrderTotals } from "@/domain/money";
import { err, ok, type Result } from "@/domain/errors";

const MAX_DISCOUNT_BPS = 10_000; // 100%

// Deliberately no price/tax field on the item shape at all, so "never allow
// the model to supply or override database pricing" holds by construction.
// discountBps is a plain, freely-resuppliable input on the estimate/order
// being built — not read from any stored customer field. See
// ADR-0009 (superseding ADR-0007's per-customer discount).
const prepareOrderInputSchema = z.object({
  customerId: z.string().min(1),
  items: z.array(
    z.object({
      productId: z.string().min(1),
      quantity: z.number(),
    }),
  ),
  discountBps: z.number().optional(),
});

export type PrepareOrderInput = z.infer<typeof prepareOrderInputSchema>;

// customerId is optional here (unlike PrepareOrderInput) — an estimate can
// be produced before any customer is identified. See estimatePrice below.
const estimatePriceInputSchema = z.object({
  customerId: z.string().min(1).optional(),
  items: z.array(
    z.object({
      productId: z.string().min(1),
      quantity: z.number(),
    }),
  ),
  discountBps: z.number().optional(),
});

export type EstimatePriceInput = z.infer<typeof estimatePriceInputSchema>;

export type PreparedOrderLine = {
  productId: string;
  skuSnapshot: string;
  nameSnapshot: string;
  quantity: number;
  unitPricePaise: number;
  taxRateBps: number;
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
};

export type PreparedOrder = {
  customer: Customer;
  items: PreparedOrderLine[];
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
};

export type EstimatedPrice = {
  customer: Customer | null;
  items: PreparedOrderLine[];
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
};

// Duplicate product lines are genuine ambiguity (merge the quantities, or is
// this a mistake?), not something to silently guess at. Shared by
// buildPreparedOrder and estimatePrice so the rule is defined once.
function findDuplicateLineItem(
  items: readonly { productId: string; quantity: number }[],
): { productId: string; quantities: number[] } | null {
  const quantitiesByProductId = new Map<string, number[]>();
  for (const item of items) {
    const seen = quantitiesByProductId.get(item.productId);
    if (seen) {
      seen.push(item.quantity);
    } else {
      quantitiesByProductId.set(item.productId, [item.quantity]);
    }
  }
  for (const [productId, quantities] of quantitiesByProductId) {
    if (quantities.length > 1) {
      return { productId, quantities };
    }
  }
  return null;
}

// Batched product lookup, per-line validation, and discount/tax pricing —
// shared by buildPreparedOrder and estimatePrice, both of which pass a plain
// discountBps (0 when the caller supplied none). Never writes.
async function buildPricedLines(
  client: DbClient,
  items: readonly { productId: string; quantity: number }[],
  discountBps: number,
): Promise<Result<PreparedOrderLine[]>> {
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

  const productIds = items.map((item) => item.productId);
  const foundProducts = await productRepository.findManyByIds(
    client,
    productIds,
  );
  const productsById = new Map(
    foundProducts.map((product) => [product.id, product]),
  );

  for (const item of items) {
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

  for (const item of items) {
    const product = productsById.get(item.productId);
    if (product && !product.active) {
      return err("PRODUCT_INACTIVE", "This product is no longer active.", {
        productId: item.productId,
      });
    }
  }

  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      return err("INVALID_QUANTITY", "Quantity must be a positive integer.", {
        productId: item.productId,
        quantity: item.quantity,
      });
    }
  }

  const lines: PreparedOrderLine[] = items.map((item) => {
    // Presence already confirmed above.
    const product = productsById.get(item.productId)!;
    const amounts = calculateLineAmounts({
      unitPricePaise: product.unitPricePaise,
      quantity: item.quantity,
      taxRateBps: product.taxRateBps,
      discountBps,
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

  return ok(lines);
}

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

  const duplicate = findDuplicateLineItem(input.items);
  if (duplicate) {
    return err(
      "DUPLICATE_LINE_ITEM",
      "The same product appears more than once in this order.",
      duplicate,
    );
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

  const linesResult = await buildPricedLines(
    client,
    input.items,
    input.discountBps ?? 0,
  );
  if (!linesResult.ok) {
    return linesResult;
  }

  const totals = calculateOrderTotals(linesResult.value);

  return ok({ customer, items: linesResult.value, ...totals });
}

export async function prepareOrder(
  input: PrepareOrderInput,
): Promise<Result<PreparedOrder>> {
  return buildPreparedOrder(db, input);
}

// Read-only price estimate — does not require a resolved customer, unlike
// prepare_order. discountBps is a plain, optional input independent of any
// customer (see ADR-0009); omitting it produces a gross (no-discount)
// estimate. Never writes. Added post-V3 so a prospective customer can ask
// "how much would this cost?" before being identified — see
// docs/dev-notes/v3.md.
export async function estimatePrice(
  rawInput: EstimatePriceInput,
): Promise<Result<EstimatedPrice>> {
  const input = estimatePriceInputSchema.parse(rawInput);

  if (input.items.length === 0) {
    return err("EMPTY_ORDER_ITEMS", "An order must contain at least one item.");
  }

  const duplicate = findDuplicateLineItem(input.items);
  if (duplicate) {
    return err(
      "DUPLICATE_LINE_ITEM",
      "The same product appears more than once in this order.",
      duplicate,
    );
  }

  let customer: Customer | null = null;
  if (input.customerId) {
    customer = await customerRepository.findById(db, input.customerId);
    if (!customer) {
      return err(
        "CUSTOMER_NOT_FOUND",
        "No customer was found for the given id.",
        {
          customerId: input.customerId,
        },
      );
    }
  }

  const linesResult = await buildPricedLines(
    db,
    input.items,
    input.discountBps ?? 0,
  );
  if (!linesResult.ok) {
    return linesResult;
  }

  const totals = calculateOrderTotals(linesResult.value);

  return ok({ customer, items: linesResult.value, ...totals });
}

// Read-only lookup by the order's own id (distinct from
// findByIdempotencyKey, which is keyed on the idempotency key used at
// creation time). Used by the get_order agent tool (V3).
export async function getOrder(
  orderId: string,
): Promise<Result<OrderWithItems>> {
  const order = await orderRepository.findById(db, orderId);
  if (!order) {
    return err("ORDER_NOT_FOUND", "No order was found for the given id.", {
      orderId,
    });
  }

  const items = await orderRepository.findItemsByOrderId(db, order.id);
  return ok({ order, items });
}

// Dashboard order-list read (V5) — most recent first, one row per order
// with the customer's display name already joined in.
export async function listOrders() {
  return orderRepository.listAll(db);
}

// Dashboard order-detail read (V5) — getOrder plus the customer's display
// name. Deliberately a separate function rather than changing
// OrderWithItems's own shape, which createOrder/insertOrderWithItems/
// findByIdempotencyKey and the V4 confirmation path already depend on
// exactly as-is.
export async function getOrderForDashboard(
  orderId: string,
): Promise<Result<OrderWithItems & { customerName: string }>> {
  const result = await getOrder(orderId);
  if (!result.ok) {
    return result;
  }

  const customer = await customerRepository.findById(
    db,
    result.value.order.customerId,
  );
  if (!customer) {
    // Unreachable via any normal business path: orders.customerId is a NOT
    // NULL FK to customers.id — see invoiceService.buildPreparedInvoice for
    // the same pattern on the identical case.
    throw new Error(
      `Data integrity violation: order ${result.value.order.id} references missing customer ${result.value.order.customerId}`,
    );
  }

  return ok({ ...result.value, customerName: customer.name });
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
        discountPaise: prepared.value.discountPaise,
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
          discountPaise: item.discountPaise,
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
    // failure and must propagate, not be silently treated as safe. See
    // db/pgErrors.ts for why this can't just check `instanceof
    // postgres.PostgresError` directly.
    if (isUniqueConstraintViolation(error, IDEMPOTENCY_KEY_CONSTRAINT)) {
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
