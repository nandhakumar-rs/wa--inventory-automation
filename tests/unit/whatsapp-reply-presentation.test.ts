import { describe, expect, it } from "vitest";

import type { ToolCallTrace } from "@/agent/orchestrator";
import { buildOutboundReply } from "@/channels/whatsapp/replyPresentation";
import { CANCEL_BUTTON_ID, CONFIRM_BUTTON_ID } from "@/channels/whatsapp/types";

function okCall(name: string, data: unknown): ToolCallTrace {
  return { name, args: {}, output: { ok: true, data } };
}

function ambiguousCandidates(count: number): { id: string; name: string }[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `id-${index}`,
    name: `Candidate ${index}`,
  }));
}

describe("buildOutboundReply", () => {
  it("attaches confirm/cancel buttons after a fresh order preview", () => {
    const reply = buildOutboundReply("Here is your order preview.", [
      okCall("prepare_order", { orderNumber: null }),
    ]);

    expect(reply.kind).toBe("buttons");
    if (reply.kind !== "buttons") return;
    expect(reply.text).toBe("Here is your order preview.");
    expect(reply.buttons.map((button) => button.id)).toEqual([
      CONFIRM_BUTTON_ID,
      CANCEL_BUTTON_ID,
    ]);
    expect(reply.header).toBe("Order preview");
    expect(reply.footer).toBe("Nothing is created until you confirm");
  });

  it("labels the header according to which preview is awaiting confirmation", () => {
    const customer = buildOutboundReply("Create this customer?", [
      okCall("propose_customer", {}),
    ]);
    const invoice = buildOutboundReply("Generate this invoice?", [
      okCall("propose_invoice", {}),
    ]);

    expect(customer.kind === "buttons" && customer.header).toBe(
      "New customer preview",
    );
    expect(invoice.kind === "buttons" && invoice.header).toBe(
      "Invoice preview",
    );
  });

  it("keeps header and footer within WhatsApp's 60-character limits", () => {
    const reply = buildOutboundReply("preview", [okCall("prepare_order", {})]);

    expect(reply.kind).toBe("buttons");
    if (reply.kind !== "buttons") return;
    expect(reply.header?.length).toBeLessThanOrEqual(60);
    expect(reply.footer?.length).toBeLessThanOrEqual(60);
  });

  it("attaches buttons after a customer proposal too", () => {
    const reply = buildOutboundReply("Create this customer?", [
      okCall("propose_customer", { name: "New Co" }),
    ]);

    expect(reply.kind).toBe("buttons");
  });

  it("does not attach buttons once the preview was confirmed in the same turn", () => {
    const reply = buildOutboundReply("Order ORD-1 created.", [
      okCall("prepare_order", {}),
      okCall("confirm_pending_action", { type: "create_order" }),
    ]);

    expect(reply.kind).toBe("text");
  });

  it("does not attach buttons once the preview was cancelled in the same turn", () => {
    const reply = buildOutboundReply("Cancelled, nothing was created.", [
      okCall("prepare_order", {}),
      okCall("cancel_pending_action", {}),
    ]);

    expect(reply.kind).toBe("text");
  });

  it("does not attach buttons when the preview tool failed", () => {
    const reply = buildOutboundReply("I could not build that order.", [
      {
        name: "prepare_order",
        args: {},
        output: {
          ok: false,
          error: { code: "PRODUCT_NOT_FOUND", message: "not found" },
        },
      },
    ]);

    expect(reply.kind).toBe("text");
  });

  it("renders ambiguous search candidates as a tappable list", () => {
    const reply = buildOutboundReply("Which customer did you mean?", [
      okCall("search_customer", {
        status: "ambiguous",
        candidates: ambiguousCandidates(3),
      }),
    ]);

    expect(reply.kind).toBe("list");
    if (reply.kind !== "list") return;
    expect(reply.rows).toHaveLength(3);
    expect(reply.rows[0]).toEqual({ id: "id-0", title: "Candidate 0" });
  });

  it("falls back to plain text when candidates exceed WhatsApp's row limit", () => {
    const reply = buildOutboundReply("Which product did you mean?", [
      okCall("search_product", {
        status: "ambiguous",
        candidates: ambiguousCandidates(11),
      }),
    ]);

    expect(reply.kind).toBe("text");
  });

  it("truncates a candidate name that exceeds the row title limit", () => {
    const reply = buildOutboundReply("Which one?", [
      okCall("search_customer", {
        status: "ambiguous",
        candidates: [
          { id: "a", name: "A".repeat(50) },
          { id: "b", name: "Short" },
        ],
      }),
    ]);

    expect(reply.kind).toBe("list");
    if (reply.kind !== "list") return;
    expect(reply.rows[0].title.length).toBeLessThanOrEqual(24);
  });

  it("stays plain text for a unique search result", () => {
    const reply = buildOutboundReply("Found ABC Interiors.", [
      okCall("search_customer", {
        status: "unique",
        customer: { id: "a", name: "ABC Interiors" },
      }),
    ]);

    expect(reply.kind).toBe("text");
  });

  it("falls back to plain text when the reply exceeds the interactive body limit", () => {
    const longReply = "x".repeat(1025);
    const reply = buildOutboundReply(longReply, [okCall("prepare_order", {})]);

    expect(reply.kind).toBe("text");
    // The agent's words are preserved in full; the confirmation statement is
    // appended because a plain-text message has no footer to carry it.
    expect(reply.text).toContain(longReply);
    expect(reply.text).toContain("Nothing is created until you confirm");
  });

  it("stays plain text when no tools ran at all", () => {
    const reply = buildOutboundReply("Hello, how can I help?", []);

    expect(reply.kind).toBe("text");
  });
});

describe("buildOutboundReply — real pending state overrides the tool trace", () => {
  it("shows Confirm/Cancel when an action is still open even if no tool ran", () => {
    // The fabrication case: the model claimed the invoice was generated and
    // called nothing, so the trace is empty while the write is still pending.
    const reply = buildOutboundReply(
      "The invoice has been generated successfully.",
      [],
      { type: "generate_invoice" },
    );

    expect(reply.kind).toBe("buttons");
    if (reply.kind !== "buttons") return;
    expect(reply.buttons.map((button) => button.id)).toEqual([
      CONFIRM_BUTTON_ID,
      CANCEL_BUTTON_ID,
    ]);
    expect(reply.header).toBe("Invoice preview");
    expect(reply.footer).toBe("Nothing is created until you confirm");
  });

  it("labels the header from the pending action's own type", () => {
    const order = buildOutboundReply("done", [], { type: "create_order" });
    const customer = buildOutboundReply("done", [], {
      type: "create_customer",
    });

    expect(order.kind === "buttons" && order.header).toBe("Order preview");
    expect(customer.kind === "buttons" && customer.header).toBe(
      "New customer preview",
    );
  });

  it("stays plain text when nothing is pending and no preview ran", () => {
    const reply = buildOutboundReply("Here are the products.", [], null);

    expect(reply.kind).toBe("text");
    expect(reply.text).not.toContain("Nothing is created");
  });
});
