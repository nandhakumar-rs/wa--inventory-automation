import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  handleInboundEvent,
  type InboundDeps,
} from "@/channels/whatsapp/handleInboundEvent";
import {
  CANCEL_BUTTON_ID,
  CONFIRM_BUTTON_ID,
  type OutboundReply,
} from "@/channels/whatsapp/types";
import { db } from "@/db/client";
import * as conversationRepository from "@/db/repositories/conversationRepository";
import * as messageRepository from "@/db/repositories/messageRepository";
import { ok, type Result } from "@/domain/errors";
import { runSeed } from "@/db/seed/seed";
import { resolveCustomer } from "@/services/customerService";
import {
  confirmPendingAction,
  findLatestInvoiceForConversation,
  preparePendingInvoice,
} from "@/services/pendingActionService";
import { createInvoice } from "@/services/invoiceService";
import { createOrder } from "@/services/orderService";
import { resolveProduct } from "@/services/productService";

beforeAll(async () => {
  execSync("npm run db:migrate", { stdio: "inherit" });
  await runSeed();
}, 30_000);

// Each test uses a unique synthetic phone number so runs never collide.
function testPhone(): string {
  return `9190000${Math.floor(Math.random() * 100_000)
    .toString()
    .padStart(5, "0")}`;
}

function buttonPayload(
  eventId: string,
  from: string,
  buttonId: string,
): unknown {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "entry-1",
        changes: [
          {
            value: {
              messages: [
                {
                  id: eventId,
                  from,
                  type: "interactive",
                  interactive: {
                    type: "button_reply",
                    button_reply: { id: buttonId, title: "Confirm" },
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function textPayload(eventId: string, from: string, body: string): unknown {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "entry-1",
        changes: [
          {
            value: {
              messages: [{ id: eventId, from, type: "text", text: { body } }],
            },
          },
        ],
      },
    ],
  };
}

type SentReply = { to: string; reply: OutboundReply };
type SentDocument = { to: string; pdfBytes: number; filename: string };
type SentLink = { to: string; pdfToken: string; invoiceNumber: string };

// A stand-in for the real orchestrator: resolves the conversation exactly
// the way runTurn does (so continuity and phone binding are genuinely
// exercised) but never calls the model.
function buildDeps(options?: { reply?: string }): {
  deps: InboundDeps;
  sentReplies: SentReply[];
  sentDocuments: SentDocument[];
  runTurnCalls: string[];
  ackedMessageIds: string[];
  sentLinks: SentLink[];
} {
  const sentReplies: SentReply[] = [];
  const sentDocuments: SentDocument[] = [];
  const runTurnCalls: string[] = [];
  const ackedMessageIds: string[] = [];
  const sentLinks: SentLink[] = [];

  const deps: InboundDeps = {
    runTurn: async (_session, userMessage, overrides) => {
      const store = overrides?.conversations;
      if (!store) {
        throw new Error("handleInboundEvent must inject a conversation store");
      }

      runTurnCalls.push(userMessage);
      const { conversationId } = await store.resolveActive(null);
      const reply = options?.reply ?? "ok";
      await store.appendTurn(conversationId, userMessage, reply);
      return { session: { conversationId }, reply, toolCalls: [] };
    },
    sendReply: async (to, reply): Promise<Result<void>> => {
      sentReplies.push({ to, reply });
      return ok(undefined);
    },
    sendInvoicePdfDocument: async (
      to,
      pdf,
      filename,
    ): Promise<Result<void>> => {
      sentDocuments.push({ to, pdfBytes: pdf.byteLength, filename });
      return ok(undefined);
    },
    sendReadReceiptWithTyping: async (messageId): Promise<Result<void>> => {
      ackedMessageIds.push(messageId);
      return ok(undefined);
    },
    sendInvoiceLink: async (
      to,
      pdfToken,
      invoiceNumber,
    ): Promise<Result<void>> => {
      sentLinks.push({ to, pdfToken, invoiceNumber });
      return ok(undefined);
    },
  };

  return {
    deps,
    sentReplies,
    sentDocuments,
    runTurnCalls,
    ackedMessageIds,
    sentLinks,
  };
}

describe("handleInboundEvent — deduplication", () => {
  it("processes a webhook event exactly once when Meta retries it", async () => {
    const { deps, runTurnCalls, sentReplies } = buildDeps();
    const eventId = `wamid.${randomUUID()}`;
    const from = testPhone();
    const payload = textPayload(eventId, from, "hello");

    await handleInboundEvent(payload, deps);
    await handleInboundEvent(payload, deps);

    expect(runTurnCalls).toHaveLength(1);
    expect(sentReplies).toHaveLength(1);
  });

  it("processes only once when duplicate deliveries arrive concurrently", async () => {
    const { deps, runTurnCalls } = buildDeps();
    const eventId = `wamid.${randomUUID()}`;
    const payload = textPayload(eventId, testPhone(), "hello");

    await Promise.all([
      handleInboundEvent(payload, deps),
      handleInboundEvent(payload, deps),
      handleInboundEvent(payload, deps),
    ]);

    expect(runTurnCalls).toHaveLength(1);
  });

  it("acknowledges the message with a read receipt and typing indicator before running the turn", async () => {
    const { deps, ackedMessageIds } = buildDeps();
    const eventId = `wamid.${randomUUID()}`;

    await handleInboundEvent(textPayload(eventId, testPhone(), "hello"), deps);

    expect(ackedMessageIds).toEqual([eventId]);
  });

  it("does not acknowledge a duplicate delivery a second time", async () => {
    const { deps, ackedMessageIds } = buildDeps();
    const payload = textPayload(`wamid.${randomUUID()}`, testPhone(), "hello");

    await handleInboundEvent(payload, deps);
    await handleInboundEvent(payload, deps);

    expect(ackedMessageIds).toHaveLength(1);
  });

  it("still processes a genuinely different event from the same sender", async () => {
    const { deps, runTurnCalls } = buildDeps();
    const from = testPhone();

    await handleInboundEvent(
      textPayload(`wamid.${randomUUID()}`, from, "first"),
      deps,
    );
    await handleInboundEvent(
      textPayload(`wamid.${randomUUID()}`, from, "second"),
      deps,
    );

    expect(runTurnCalls).toEqual(["first", "second"]);
  });
});

describe("handleInboundEvent — conversation resolution by phone", () => {
  it("binds a new conversation to the sender's number", async () => {
    const { deps } = buildDeps();
    const from = testPhone();

    await handleInboundEvent(
      textPayload(`wamid.${randomUUID()}`, from, "hello"),
      deps,
    );

    const conversation = await conversationRepository.findLatestByWhatsappPhone(
      db,
      from,
    );
    expect(conversation).not.toBeNull();
    expect(conversation?.whatsappPhone).toBe(from);
  });

  it("continues the same conversation across messages from one number", async () => {
    const { deps } = buildDeps();
    const from = testPhone();

    await handleInboundEvent(
      textPayload(`wamid.${randomUUID()}`, from, "first"),
      deps,
    );
    const first = await conversationRepository.findLatestByWhatsappPhone(
      db,
      from,
    );

    await handleInboundEvent(
      textPayload(`wamid.${randomUUID()}`, from, "second"),
      deps,
    );
    const second = await conversationRepository.findLatestByWhatsappPhone(
      db,
      from,
    );

    expect(second?.id).toBe(first?.id);

    // Both turns landed in the one conversation: 2 messages per turn.
    const stored = await messageRepository.findByConversationId(
      db,
      second?.id ?? "",
    );
    expect(stored).toHaveLength(4);
  });

  it("keeps different senders in separate conversations", async () => {
    const { deps } = buildDeps();
    const alice = testPhone();
    const bob = testPhone();

    await handleInboundEvent(
      textPayload(`wamid.${randomUUID()}`, alice, "hi"),
      deps,
    );
    await handleInboundEvent(
      textPayload(`wamid.${randomUUID()}`, bob, "hi"),
      deps,
    );

    const aliceConversation =
      await conversationRepository.findLatestByWhatsappPhone(db, alice);
    const bobConversation =
      await conversationRepository.findLatestByWhatsappPhone(db, bob);

    expect(aliceConversation?.id).not.toBe(bobConversation?.id);
  });
});

describe("handleInboundEvent — unsupported message types", () => {
  it("answers politely and never runs a turn for an image message", async () => {
    const { deps, runTurnCalls, sentReplies } = buildDeps();
    const from = testPhone();

    await handleInboundEvent(
      {
        object: "whatsapp_business_account",
        entry: [
          {
            id: "entry-1",
            changes: [
              {
                value: {
                  messages: [
                    { id: `wamid.${randomUUID()}`, from, type: "image" },
                  ],
                },
              },
            ],
          },
        ],
      },
      deps,
    );

    expect(runTurnCalls).toHaveLength(0);
    expect(sentReplies).toHaveLength(1);
    expect(sentReplies[0].reply.kind).toBe("text");
    expect(sentReplies[0].reply.text).toContain("text messages");
  });

  it("does nothing at all for a delivery-status callback", async () => {
    const { deps, runTurnCalls, sentReplies } = buildDeps();

    await handleInboundEvent(
      {
        object: "whatsapp_business_account",
        entry: [{ id: "e", changes: [{ value: { statuses: [{}] } }] }],
      },
      deps,
    );

    expect(runTurnCalls).toHaveLength(0);
    expect(sentReplies).toHaveLength(0);
  });
});

describe("handleInboundEvent — delivery and processing failures", () => {
  it("does not throw when the outbound send fails", async () => {
    const { deps } = buildDeps();
    const failing: InboundDeps = {
      ...deps,
      sendReply: async () => ({
        ok: false,
        error: {
          code: "WHATSAPP_DELIVERY_FAILED",
          message: "WhatsApp send timed out.",
        },
      }),
    };

    await expect(
      handleInboundEvent(
        textPayload(`wamid.${randomUUID()}`, testPhone(), "hello"),
        failing,
      ),
    ).resolves.toBeUndefined();
  });

  it("a failed send does not re-run the turn or duplicate work on retry", async () => {
    const runTurnCalls: string[] = [];
    const { deps } = buildDeps();
    const failing: InboundDeps = {
      ...deps,
      runTurn: async (session, userMessage, overrides) => {
        runTurnCalls.push(userMessage);
        return deps.runTurn(session, userMessage, overrides);
      },
      sendReply: async () => ({
        ok: false,
        error: {
          code: "WHATSAPP_DELIVERY_FAILED",
          message: "WhatsApp send failed with status 500.",
        },
      }),
    };

    const payload = textPayload(`wamid.${randomUUID()}`, testPhone(), "hello");
    await handleInboundEvent(payload, failing);
    await handleInboundEvent(payload, failing);

    expect(runTurnCalls).toHaveLength(1);
  });

  it("swallows a thrown turn so Meta still gets a 200, and does not retry it", async () => {
    const { deps } = buildDeps();
    const throwing: InboundDeps = {
      ...deps,
      runTurn: async () => {
        throw new Error("simulated orchestrator failure");
      },
    };

    const payload = textPayload(`wamid.${randomUUID()}`, testPhone(), "hello");

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      handleInboundEvent(payload, throwing),
    ).resolves.toBeUndefined();
    errorSpy.mockRestore();

    // The claim survives the failure, so a Meta retry is still suppressed.
    const { deps: healthy, runTurnCalls } = buildDeps();
    await handleInboundEvent(payload, healthy);
    expect(runTurnCalls).toHaveLength(0);
  });
});

describe("handleInboundEvent — invoice document delivery", () => {
  it("sends the invoice PDF as a document after an invoice is confirmed", async () => {
    const from = testPhone();

    // First turn binds a conversation to this number.
    const { deps: setupDeps } = buildDeps();
    await handleInboundEvent(
      textPayload(`wamid.${randomUUID()}`, from, "hello"),
      setupDeps,
    );
    const conversation = await conversationRepository.findLatestByWhatsappPhone(
      db,
      from,
    );
    const conversationId = conversation?.id ?? "";

    // Build a real, confirmed invoice on that conversation.
    const customer = await resolveCustomer("ABC Interiors");
    const product = await resolveProduct("CHAIR-A");
    if (!customer.ok || !product.ok) {
      throw new Error("Seed data missing — cannot run invoice delivery test.");
    }
    const order = await createOrder(
      {
        customerId: customer.value.id,
        items: [{ productId: product.value.id, quantity: 1 }],
      },
      randomUUID(),
    );
    if (!order.ok) {
      throw new Error("Failed to create order fixture.");
    }
    const prepared = await preparePendingInvoice(
      conversationId,
      order.value.order.id,
    );
    if (!prepared.ok) {
      throw new Error("Failed to prepare invoice fixture.");
    }
    const confirmed = await confirmPendingAction(conversationId);
    if (!confirmed.ok) {
      throw new Error("Failed to confirm invoice fixture.");
    }

    // Now a turn whose trace says an invoice was just confirmed.
    const { deps, sentDocuments } = buildDeps();
    const invoiceTurn: InboundDeps = {
      ...deps,
      runTurn: async (_session, userMessage, overrides) => {
        const store = overrides?.conversations;
        if (!store) throw new Error("missing conversation store");
        const resolved = await store.resolveActive(null);
        await store.appendTurn(resolved.conversationId, userMessage, "done");
        return {
          session: { conversationId: resolved.conversationId },
          reply: "Invoice created.",
          toolCalls: [
            {
              name: "confirm_pending_action",
              args: {},
              output: { ok: true, data: { type: "generate_invoice" } },
            },
          ],
        };
      },
    };

    await handleInboundEvent(
      textPayload(`wamid.${randomUUID()}`, from, "yes"),
      invoiceTurn,
    );

    expect(sentDocuments).toHaveLength(1);
    expect(sentDocuments[0].to).toBe(from);
    expect(sentDocuments[0].filename).toMatch(/^INV-\d+\.pdf$/);
  });

  it("falls back to a tappable link when the document attachment fails", async () => {
    const from = testPhone();

    const { deps: setupDeps } = buildDeps();
    await handleInboundEvent(
      textPayload(`wamid.${randomUUID()}`, from, "hello"),
      setupDeps,
    );
    const conversation = await conversationRepository.findLatestByWhatsappPhone(
      db,
      from,
    );
    const conversationId = conversation?.id ?? "";

    const customer = await resolveCustomer("ABC Interiors");
    const product = await resolveProduct("CHAIR-A");
    if (!customer.ok || !product.ok) {
      throw new Error("Seed data missing.");
    }
    const order = await createOrder(
      {
        customerId: customer.value.id,
        items: [{ productId: product.value.id, quantity: 1 }],
      },
      randomUUID(),
    );
    if (!order.ok) throw new Error("order fixture failed");
    const prepared = await preparePendingInvoice(
      conversationId,
      order.value.order.id,
    );
    if (!prepared.ok) throw new Error("invoice fixture failed");
    const confirmed = await confirmPendingAction(conversationId);
    if (!confirmed.ok) throw new Error("confirm fixture failed");

    const { deps, sentDocuments, sentLinks } = buildDeps();
    const failingDoc: InboundDeps = {
      ...deps,
      sendInvoicePdfDocument: async () => ({
        ok: false,
        error: {
          code: "WHATSAPP_DELIVERY_FAILED",
          message: "WhatsApp send failed with status 400.",
        },
      }),
      runTurn: async (_session, userMessage, overrides) => {
        const store = overrides?.conversations;
        if (!store) throw new Error("missing conversation store");
        const resolved = await store.resolveActive(null);
        await store.appendTurn(resolved.conversationId, userMessage, "done");
        return {
          session: { conversationId: resolved.conversationId },
          reply: "Invoice created.",
          toolCalls: [
            {
              name: "confirm_pending_action",
              args: {},
              output: { ok: true, data: { type: "generate_invoice" } },
            },
          ],
        };
      },
    };

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await handleInboundEvent(
      textPayload(`wamid.${randomUUID()}`, from, "yes"),
      failingDoc,
    );
    errorSpy.mockRestore();

    expect(sentDocuments).toHaveLength(0);
    expect(sentLinks).toHaveLength(1);
    expect(sentLinks[0].invoiceNumber).toMatch(/^INV-\d+$/);
  });

  it("sends the document again when the user asks for it via send_invoice_pdf", async () => {
    const from = testPhone();

    const { deps: setupDeps } = buildDeps();
    await handleInboundEvent(
      textPayload(`wamid.${randomUUID()}`, from, "hello"),
      setupDeps,
    );

    const customer = await resolveCustomer("ABC Interiors");
    const product = await resolveProduct("CHAIR-A");
    if (!customer.ok || !product.ok) throw new Error("seed missing");
    const order = await createOrder(
      {
        customerId: customer.value.id,
        items: [{ productId: product.value.id, quantity: 1 }],
      },
      randomUUID(),
    );
    if (!order.ok) throw new Error("order fixture failed");
    const invoice = await createInvoice(order.value.order.id);
    if (!invoice.ok) throw new Error("invoice fixture failed");
    const invoiceNumber = invoice.value.invoiceNumber;

    const { deps, sentDocuments } = buildDeps();
    const shareTurn: InboundDeps = {
      ...deps,
      runTurn: async (_session, userMessage, overrides) => {
        const store = overrides?.conversations;
        if (!store) throw new Error("missing conversation store");
        const resolved = await store.resolveActive(null);
        await store.appendTurn(resolved.conversationId, userMessage, "sending");
        return {
          session: { conversationId: resolved.conversationId },
          reply: "Sending it now.",
          toolCalls: [
            {
              name: "send_invoice_pdf",
              args: { invoice_number: invoiceNumber },
              output: { ok: true, data: { invoiceNumber } },
            },
          ],
        };
      },
    };

    await handleInboundEvent(
      textPayload(`wamid.${randomUUID()}`, from, `send me ${invoiceNumber}`),
      shareTurn,
    );

    expect(sentDocuments).toHaveLength(1);
    expect(sentDocuments[0].filename).toBe(`${invoiceNumber}.pdf`);
    // Real rendered PDF bytes, not a URL.
    expect(sentDocuments[0].pdfBytes).toBeGreaterThan(500);
  });

  it("does not send a document when no invoice was confirmed", async () => {
    const { deps, sentDocuments } = buildDeps();

    await handleInboundEvent(
      textPayload(`wamid.${randomUUID()}`, testPhone(), "hello"),
      deps,
    );

    expect(sentDocuments).toHaveLength(0);
  });
});

describe("handleInboundEvent — Confirm/Cancel taps bypass the model (ADR-0012)", () => {
  async function conversationForPhone(from: string): Promise<string> {
    const { deps } = buildDeps();
    await handleInboundEvent(
      textPayload(`wamid.${randomUUID()}`, from, "hello"),
      deps,
    );
    const conversation = await conversationRepository.findLatestByWhatsappPhone(
      db,
      from,
    );
    return conversation?.id ?? "";
  }

  async function pendingInvoiceFor(conversationId: string): Promise<void> {
    const customer = await resolveCustomer("ABC Interiors");
    const product = await resolveProduct("CHAIR-A");
    if (!customer.ok || !product.ok) throw new Error("seed missing");
    const order = await createOrder(
      {
        customerId: customer.value.id,
        items: [{ productId: product.value.id, quantity: 1 }],
      },
      randomUUID(),
    );
    if (!order.ok) throw new Error("order fixture failed");
    const prepared = await preparePendingInvoice(
      conversationId,
      order.value.order.id,
    );
    if (!prepared.ok) throw new Error("invoice preview fixture failed");
  }

  it("creates the invoice and sends the PDF even when runTurn would throw", async () => {
    const from = testPhone();
    const conversationId = await conversationForPhone(from);
    await pendingInvoiceFor(conversationId);

    const { deps, sentDocuments, sentReplies } = buildDeps();
    const modelWouldFail: InboundDeps = {
      ...deps,
      // Proves the confirmation path never consults the model: the three
      // live incidents all had the model receive this exact tap and skip
      // confirm_pending_action entirely.
      runTurn: async () => {
        throw new Error("the model must not be involved in a button tap");
      },
    };

    await handleInboundEvent(
      buttonPayload(`wamid.${randomUUID()}`, from, CONFIRM_BUTTON_ID),
      modelWouldFail,
    );

    const invoice = await findLatestInvoiceForConversation(conversationId);
    expect(invoice).not.toBeNull();
    expect(sentReplies).toHaveLength(1);
    expect(sentReplies[0].reply.text).toContain(invoice?.invoiceNumber ?? "");
    expect(sentDocuments).toHaveLength(1);
  });

  it("cancels without writing anything on a Cancel tap", async () => {
    const from = testPhone();
    const conversationId = await conversationForPhone(from);
    await pendingInvoiceFor(conversationId);

    const { deps, sentReplies, sentDocuments } = buildDeps();
    await handleInboundEvent(
      buttonPayload(`wamid.${randomUUID()}`, from, CANCEL_BUTTON_ID),
      deps,
    );

    expect(await findLatestInvoiceForConversation(conversationId)).toBeNull();
    expect(sentReplies[0].reply.text).toContain("Cancelled");
    expect(sentDocuments).toHaveLength(0);
  });

  it("answers honestly when nothing is pending, and writes nothing", async () => {
    const from = testPhone();
    const conversationId = await conversationForPhone(from);

    const { deps, sentReplies } = buildDeps();
    await handleInboundEvent(
      buttonPayload(`wamid.${randomUUID()}`, from, CONFIRM_BUTTON_ID),
      deps,
    );

    expect(sentReplies[0].reply.text).toContain("nothing was created");
    expect(await findLatestInvoiceForConversation(conversationId)).toBeNull();
  });

  it("does not create a second invoice when Confirm is tapped twice", async () => {
    const from = testPhone();
    const conversationId = await conversationForPhone(from);
    await pendingInvoiceFor(conversationId);

    const { deps } = buildDeps();
    await handleInboundEvent(
      buttonPayload(`wamid.${randomUUID()}`, from, CONFIRM_BUTTON_ID),
      deps,
    );
    const first = await findLatestInvoiceForConversation(conversationId);

    await handleInboundEvent(
      buttonPayload(`wamid.${randomUUID()}`, from, CONFIRM_BUTTON_ID),
      deps,
    );
    const second = await findLatestInvoiceForConversation(conversationId);

    expect(second?.invoiceNumber).toBe(first?.invoiceNumber);
  });
});
