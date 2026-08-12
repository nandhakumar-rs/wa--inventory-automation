export type ErrorCode =
  | "CUSTOMER_NOT_FOUND"
  | "CUSTOMER_AMBIGUOUS"
  | "PRODUCT_NOT_FOUND"
  | "PRODUCT_AMBIGUOUS"
  | "PRODUCT_INACTIVE"
  | "INVALID_QUANTITY"
  | "EMPTY_ORDER_ITEMS"
  | "DUPLICATE_LINE_ITEM"
  | "ORDER_NOT_FOUND"
  | "INVOICE_NOT_FOUND"
  | "INVOICE_HAS_NO_ITEMS"
  | "MODEL_UNAVAILABLE"
  | "CUSTOMER_ALREADY_EXISTS"
  | "INVALID_DISCOUNT"
  | "TOOL_EXECUTION_FAILED"
  | "PENDING_ACTION_NOT_FOUND"
  | "PENDING_ACTION_EXPIRED"
  | "PENDING_ACTION_ALREADY_EXECUTED"
  | "WEBHOOK_SIGNATURE_INVALID"
  | "WEBHOOK_EVENT_ALREADY_PROCESSED"
  | "WHATSAPP_DELIVERY_FAILED";

// Plain data, never thrown — callers switch on `code` (a stable string union),
// never on `message`. Real exceptions are reserved for genuine infrastructure
// failures (e.g. a lost DB connection), not expected business outcomes.
export type DomainError = Readonly<{
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
}>;

export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: DomainError };

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function err<T>(
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
): Result<T> {
  return { ok: false, error: { code, message, details } };
}

// Collapses a candidate list from a search into exactly one match, or a
// structured not-found/ambiguous error — never silently picks between
// multiple plausible matches.
export function pickSingleCandidate<T>(
  candidates: readonly T[],
  notFoundCode: ErrorCode,
  ambiguousCode: ErrorCode,
): Result<T> {
  if (candidates.length === 0) {
    return err(notFoundCode, "No matching record was found.");
  }

  if (candidates.length > 1) {
    return err(ambiguousCode, "Multiple matching records were found.", {
      candidates,
    });
  }

  return ok(candidates[0]);
}
