import type { ConfirmedPendingAction } from "@/services/pendingActionService";
import type { DomainError } from "@/domain/errors";
import { formatPaiseAsInr } from "@/domain/money";

// Messages for the deterministic confirm/cancel path (ADR-0012). Composed
// here from the actual write result rather than by the model, so what the
// user is told always matches what the database did. Deliberately plain and
// factual — this text is never generated.

export function describeConfirmation(result: ConfirmedPendingAction): string {
  switch (result.type) {
    case "create_order": {
      const { order } = result.result;
      return `Order *${order.orderNumber}* has been created. Total ${formatPaiseAsInr(order.totalPaise)}.\n\nWould you like an invoice for this order?`;
    }
    case "generate_invoice": {
      const invoice = result.result;
      return `Invoice *${invoice.invoiceNumber}* has been generated. Total ${formatPaiseAsInr(invoice.totalPaise)}. Sending the PDF now.`;
    }
    case "create_customer": {
      // Creating the customer never also places their order — the order
      // still needs its own preview and confirmation (ADR-0011, rule 14).
      return `Customer *${result.result.name}* has been created. No order has been placed yet — tell me what they would like to order and I'll prepare it.`;
    }
  }
}

export function describeConfirmationFailure(error: DomainError): string {
  switch (error.code) {
    case "PENDING_ACTION_NOT_FOUND":
      return "There's nothing waiting for confirmation right now, so nothing was created.";
    case "PENDING_ACTION_EXPIRED":
      return "That confirmation expired before it was completed, so nothing was created. Ask again and I'll prepare a fresh preview.";
    case "PENDING_ACTION_ALREADY_EXECUTED":
      return "That was already completed — nothing further was created.";
    default:
      return "I couldn't complete that just now, and nothing was created. Please try again.";
  }
}

export function describeCancellation(): string {
  return "Cancelled — nothing was created.";
}

export function describeCancellationFailure(error: DomainError): string {
  switch (error.code) {
    case "PENDING_ACTION_ALREADY_EXECUTED":
      return "That has already been completed, so it can't be cancelled.";
    case "PENDING_ACTION_NOT_FOUND":
    case "PENDING_ACTION_EXPIRED":
      return "There's nothing waiting for confirmation right now.";
    default:
      return "I couldn't cancel that just now. Please try again.";
  }
}
