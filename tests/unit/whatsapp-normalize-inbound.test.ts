import { describe, expect, it } from "vitest";

import { normalizeInboundMessages } from "@/channels/whatsapp/normalizeInboundMessage";
import { CANCEL_BUTTON_ID, CONFIRM_BUTTON_ID } from "@/channels/whatsapp/types";

function payloadWithMessages(messages: unknown[]): unknown {
  return {
    object: "whatsapp_business_account",
    entry: [{ id: "entry-1", changes: [{ value: { messages } }] }],
  };
}

describe("normalizeInboundMessages", () => {
  it("normalizes a plain text message", () => {
    const result = normalizeInboundMessages(
      payloadWithMessages([
        {
          id: "wamid.1",
          from: "919000000001",
          type: "text",
          text: { body: "2 chair-a please" },
        },
      ]),
    );

    expect(result).toEqual([
      {
        kind: "message",
        eventId: "wamid.1",
        from: "919000000001",
        text: "2 chair-a please",
        intent: null,
      },
    ]);
  });

  it("translates a confirm button tap into affirmative text", () => {
    const result = normalizeInboundMessages(
      payloadWithMessages([
        {
          id: "wamid.2",
          from: "919000000001",
          type: "interactive",
          interactive: {
            type: "button_reply",
            button_reply: { id: CONFIRM_BUTTON_ID, title: "Confirm" },
          },
        },
      ]),
    );

    expect(result[0]).toMatchObject({
      kind: "message",
      text: "yes, confirm",
      intent: "confirm",
    });
  });

  it("translates a cancel button tap into negative text", () => {
    const result = normalizeInboundMessages(
      payloadWithMessages([
        {
          id: "wamid.3",
          from: "919000000001",
          type: "interactive",
          interactive: {
            type: "button_reply",
            button_reply: { id: CANCEL_BUTTON_ID, title: "Cancel" },
          },
        },
      ]),
    );

    expect(result[0]).toMatchObject({
      kind: "message",
      text: "no, cancel",
      intent: "cancel",
    });
  });

  it("falls back to the button title for an unrecognised button id", () => {
    const result = normalizeInboundMessages(
      payloadWithMessages([
        {
          id: "wamid.4",
          from: "919000000001",
          type: "interactive",
          interactive: {
            type: "button_reply",
            button_reply: { id: "something_else", title: "Show products" },
          },
        },
      ]),
    );

    expect(result[0]).toMatchObject({
      kind: "message",
      text: "Show products",
      // Not one of our own buttons, so it stays model-interpreted.
      intent: null,
    });
  });

  it("treats a list row selection as the candidate name typed back", () => {
    const result = normalizeInboundMessages(
      payloadWithMessages([
        {
          id: "wamid.5",
          from: "919000000001",
          type: "interactive",
          interactive: {
            type: "list_reply",
            list_reply: { id: "candidate-uuid", title: "ABC Interiors" },
          },
        },
      ]),
    );

    expect(result[0]).toMatchObject({
      kind: "message",
      text: "ABC Interiors",
      intent: null,
    });
  });

  it("marks non-text message types as unsupported without dropping them", () => {
    const result = normalizeInboundMessages(
      payloadWithMessages([
        { id: "wamid.6", from: "919000000001", type: "image", image: {} },
      ]),
    );

    expect(result).toEqual([
      {
        kind: "unsupported",
        eventId: "wamid.6",
        from: "919000000001",
        messageType: "image",
      },
    ]);
  });

  it("returns nothing for a delivery-status callback carrying no messages", () => {
    const result = normalizeInboundMessages({
      object: "whatsapp_business_account",
      entry: [{ id: "entry-1", changes: [{ value: { statuses: [{}] } }] }],
    });

    expect(result).toEqual([]);
  });

  it("returns nothing rather than throwing for an unrecognisable payload", () => {
    expect(normalizeInboundMessages(null)).toEqual([]);
    expect(normalizeInboundMessages({ unexpected: true })).toEqual([]);
    expect(normalizeInboundMessages("not an object")).toEqual([]);
  });

  it("normalizes every message in a multi-message batch", () => {
    const result = normalizeInboundMessages(
      payloadWithMessages([
        {
          id: "wamid.7",
          from: "919000000001",
          type: "text",
          text: { body: "first" },
        },
        {
          id: "wamid.8",
          from: "919000000002",
          type: "text",
          text: { body: "second" },
        },
      ]),
    );

    expect(result).toHaveLength(2);
    expect(result.map((message) => message.eventId)).toEqual([
      "wamid.7",
      "wamid.8",
    ]);
  });
});
