import { z } from "zod";

import { runTurn, type ToolCallTrace } from "@/agent/orchestrator";
import type { ErrorCode, Result } from "@/domain/errors";
import {
  appendConversationTurn,
  resolveActiveConversationByWhatsappPhone,
} from "@/services/conversationService";
import { getInvoicePdfByNumber } from "@/services/invoicePdfService";
import {
  cancelPendingAction,
  confirmPendingAction,
  findLatestInvoiceForConversation,
  findOpenPendingAction,
} from "@/services/pendingActionService";
import {
  claimWebhookEvent,
  markWebhookEventProcessed,
} from "@/services/webhookEventService";

import {
  describeCancellation,
  describeCancellationFailure,
  describeConfirmation,
  describeConfirmationFailure,
} from "./confirmationOutcome";
import { normalizeInboundMessages } from "./normalizeInboundMessage";
import { buildOutboundReply } from "./replyPresentation";
import {
  sendInvoiceLink,
  sendInvoicePdfDocument,
  sendReadReceiptWithTyping,
  sendReply,
} from "./sendMessage";
import type { NormalizedInbound, OutboundReply } from "./types";

const UNSUPPORTED_MESSAGE_REPLY =
  "Sorry, I can only read text messages right now. Please describe what you need in a message.";

// Same injection pattern the orchestrator already uses (RunTurnDeps): the
// real wiring is the default, and tests substitute doubles so no automated
// run ever calls the paid model or Meta's Graph API.
export type InboundDeps = {
  runTurn: (
    session: { conversationId: string | null },
    userMessage: string,
    overrides: Parameters<typeof runTurn>[2],
  ) => Promise<{
    session: { conversationId: string | null };
    reply: string;
    toolCalls: ToolCallTrace[];
  }>;
  sendReply: (to: string, reply: OutboundReply) => Promise<Result<void>>;
  sendInvoicePdfDocument: (
    to: string,
    pdf: Buffer,
    filename: string,
  ) => Promise<Result<void>>;
  sendReadReceiptWithTyping: (messageId: string) => Promise<Result<void>>;
  sendInvoiceLink: (
    to: string,
    pdfToken: string,
    invoiceNumber: string,
  ) => Promise<Result<void>>;
};

const defaultDeps: InboundDeps = {
  runTurn,
  sendReply,
  sendInvoicePdfDocument,
  sendReadReceiptWithTyping,
  sendInvoiceLink,
};

const sharedInvoiceSchema = z.object({ invoiceNumber: z.string().min(1) });

// Invoice numbers the model asked to be sent this turn, via send_invoice_pdf.
function invoiceNumbersToShare(toolCalls: readonly ToolCallTrace[]): string[] {
  const numbers: string[] = [];
  for (const call of toolCalls) {
    if (call.name !== "send_invoice_pdf" || !call.output.ok) continue;
    const parsed = sharedInvoiceSchema.safeParse(call.output.data);
    if (parsed.success) numbers.push(parsed.data.invoiceNumber);
  }
  return numbers;
}

const confirmedInvoiceSchema = z.object({
  type: z.literal("generate_invoice"),
});

// Phone numbers are personal data and must not appear in logs (CLAUDE.md).
// The last two digits are kept so one conversation can still be followed
// through a log file without identifying the sender.
function redactPhone(phone: string): string {
  return phone.length <= 2 ? "**" : `***${phone.slice(-2)}`;
}

function logWebhook(
  event: string,
  fields: Record<string, string | number | boolean>,
): void {
  console.log(JSON.stringify({ level: "info", event, ...fields }));
}

function logWebhookError(event: string, code: ErrorCode, detail: string): void {
  console.error(JSON.stringify({ level: "error", event, code, detail }));
}

function invoiceWasConfirmed(toolCalls: readonly ToolCallTrace[]): boolean {
  return toolCalls.some(
    (call) =>
      call.name === "confirm_pending_action" &&
      call.output.ok &&
      confirmedInvoiceSchema.safeParse(call.output.data).success,
  );
}

// Renders the invoice and delivers it as a WhatsApp document. The bytes are
// uploaded to Meta directly rather than sent as a link, so delivery does not
// depend on this server being publicly reachable. Failure is logged and
// swallowed on purpose: the invoice itself already exists and is visible in
// the dashboard, and re-running the turn to retry delivery would risk
// duplicating business records.
async function deliverInvoiceByNumber(
  invoiceNumber: string,
  to: string,
  deps: InboundDeps,
): Promise<void> {
  const rendered = await getInvoicePdfByNumber(invoiceNumber);
  if (!rendered.ok) {
    logWebhookError(
      "whatsapp_invoice_render_failed",
      rendered.error.code,
      rendered.error.message,
    );
    return;
  }

  const { invoice, pdf } = rendered.value;
  const sent = await deps.sendInvoicePdfDocument(
    to,
    pdf,
    `${invoice.invoiceNumber}.pdf`,
  );
  if (sent.ok) {
    return;
  }

  logWebhookError(
    "whatsapp_invoice_document_failed",
    sent.error.code,
    sent.error.message,
  );

  // Last resort only: a tappable link, so a failed attachment still leaves
  // the user with a way to reach the invoice.
  const linked = await deps.sendInvoiceLink(
    to,
    invoice.pdfToken,
    invoice.invoiceNumber,
  );
  if (!linked.ok) {
    logWebhookError(
      "whatsapp_invoice_link_failed",
      linked.error.code,
      linked.error.message,
    );
  }
}

// A tapped Confirm/Cancel button is an unambiguous human decision, so it is
// executed directly and never routed through the model (ADR-0012). Three
// separate incidents had the model receive a Confirm tap, skip
// confirm_pending_action entirely, and then report the write as done.
async function processButtonDecision(
  inbound: Extract<NormalizedInbound, { kind: "message" }>,
  intent: "confirm" | "cancel",
  deps: InboundDeps,
): Promise<void> {
  // Resolved the same way a model-driven turn would, so the conversation and
  // its pending action are identical either way.
  const { conversationId } = await resolveActiveConversationByWhatsappPhone(
    inbound.from,
  );

  let reply: string;
  let invoiceNumber: string | null = null;

  if (intent === "cancel") {
    const cancelled = await cancelPendingAction(conversationId);
    reply = cancelled.ok
      ? describeCancellation()
      : describeCancellationFailure(cancelled.error);
  } else {
    const confirmed = await confirmPendingAction(conversationId);
    if (confirmed.ok) {
      reply = describeConfirmation(confirmed.value);
      if (confirmed.value.type === "generate_invoice") {
        invoiceNumber = confirmed.value.result.invoiceNumber;
      }
    } else {
      reply = describeConfirmationFailure(confirmed.error);
    }
  }

  logWebhook("whatsapp_button_decision", {
    from: redactPhone(inbound.from),
    conversationId,
    intent,
  });

  // Persisted exactly like a model turn so history stays continuous and the
  // send_invoice_pdf gate can see the invoice number was shown.
  await appendConversationTurn(conversationId, inbound.text, reply);

  const sent = await deps.sendReply(inbound.from, {
    kind: "text",
    text: reply,
  });
  if (!sent.ok) {
    logWebhookError(
      "whatsapp_reply_send_failed",
      sent.error.code,
      sent.error.message,
    );
  }

  if (invoiceNumber) {
    await deliverInvoiceByNumber(invoiceNumber, inbound.from, deps);
  }
}

async function processMessage(
  inbound: NormalizedInbound,
  deps: InboundDeps,
): Promise<void> {
  // Acknowledge immediately so the sender sees blue ticks and a typing
  // bubble rather than silence while the model works. Result deliberately
  // ignored — this is presentation only.
  await deps.sendReadReceiptWithTyping(inbound.eventId);

  if (inbound.kind === "unsupported") {
    logWebhook("whatsapp_unsupported_message", {
      from: redactPhone(inbound.from),
      messageType: inbound.messageType,
    });
    await deps.sendReply(inbound.from, {
      kind: "text",
      text: UNSUPPORTED_MESSAGE_REPLY,
    });
    return;
  }

  if (inbound.intent) {
    await processButtonDecision(inbound, inbound.intent, deps);
    return;
  }

  // Continuity comes from the sender's number, not a caller-held id, so the
  // orchestrator's conversation store is swapped for the phone-keyed one.
  // Everything else about the turn — tools, model, confirmation rules — is
  // exactly what the CLI simulator runs.
  const { session, reply, toolCalls } = await deps.runTurn(
    { conversationId: null },
    inbound.text,
    {
      conversations: {
        resolveActive: () =>
          resolveActiveConversationByWhatsappPhone(inbound.from),
        appendTurn: appendConversationTurn,
      },
    },
  );

  const conversationId = session.conversationId;
  logWebhook("whatsapp_turn_completed", {
    from: redactPhone(inbound.from),
    conversationId: conversationId ?? "unknown",
    toolCallCount: toolCalls.length,
  });

  // Read from the database, not from this turn's tool calls: if the model
  // claimed a write happened when it did not, the pending action is still
  // open and the user must still be shown a way to complete it (ADR-0012).
  const openPendingAction = conversationId
    ? await findOpenPendingAction(conversationId)
    : null;

  const sent = await deps.sendReply(
    inbound.from,
    buildOutboundReply(reply, toolCalls, openPendingAction),
  );
  if (!sent.ok) {
    // The turn itself succeeded and is durably recorded; only delivery
    // failed. Never retried here — Meta's own retry plus the webhook-event
    // dedup table decide whether this event is processed again at all.
    logWebhookError(
      "whatsapp_reply_send_failed",
      sent.error.code,
      sent.error.message,
    );
  }

  // Two paths lead to a document: an invoice just confirmed in this turn,
  // or the user explicitly asking for one back via share_invoice_pdf. Both
  // are de-duplicated so a confirm-then-share in one turn sends once.
  const toDeliver = new Set(invoiceNumbersToShare(toolCalls));
  if (conversationId && invoiceWasConfirmed(toolCalls)) {
    const latest = await findLatestInvoiceForConversation(conversationId);
    if (latest) {
      toDeliver.add(latest.invoiceNumber);
    }
  }

  for (const invoiceNumber of toDeliver) {
    await deliverInvoiceByNumber(invoiceNumber, inbound.from, deps);
  }
}

/**
 * Processes one verified webhook payload: deduplicates each message against
 * the webhook_events table, then runs the agent turn and replies.
 *
 * Never throws — the route must answer Meta with 200 even when a single
 * message fails, or Meta will retry an event whose side effects may already
 * have happened.
 */
export async function handleInboundEvent(
  payload: unknown,
  deps: InboundDeps = defaultDeps,
): Promise<void> {
  const messages = normalizeInboundMessages(payload);

  for (const inbound of messages) {
    // The unique index on webhook_events.event_id is what makes a Meta
    // retry safe — including a retry that arrives while the first delivery
    // is still being processed.
    const claim = await claimWebhookEvent(inbound.eventId);
    if (!claim.ok) {
      logWebhook("whatsapp_duplicate_event_skipped", {
        code: claim.error.code,
      });
      continue;
    }

    try {
      await processMessage(inbound, deps);
      await markWebhookEventProcessed(claim.value.webhookEventId, "processed");
    } catch (error) {
      // Marked 'failed' rather than deleted: the claim must survive so a
      // retry of the same event cannot re-run side effects that may have
      // partially completed.
      await markWebhookEventProcessed(claim.value.webhookEventId, "failed");
      logWebhookError(
        "whatsapp_event_processing_failed",
        "TOOL_EXECUTION_FAILED",
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}
