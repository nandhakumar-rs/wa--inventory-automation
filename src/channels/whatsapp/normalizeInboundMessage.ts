import { z } from "zod";

import {
  CANCEL_BUTTON_ID,
  CONFIRM_BUTTON_ID,
  type NormalizedInbound,
} from "./types";

// Only the fields this adapter actually uses are described. Everything else
// Meta sends (profile names, metadata, timestamps, contacts, statuses) is
// deliberately ignored rather than parsed — CLAUDE.md's "send the model only
// the minimum fields necessary" applies just as much to what we read.
const textMessageSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  type: z.literal("text"),
  text: z.object({ body: z.string() }),
});

const interactiveMessageSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  type: z.literal("interactive"),
  interactive: z.union([
    z.object({
      type: z.literal("button_reply"),
      button_reply: z.object({ id: z.string(), title: z.string() }),
    }),
    z.object({
      type: z.literal("list_reply"),
      list_reply: z.object({ id: z.string(), title: z.string() }),
    }),
  ]),
});

// Any other message type (image, audio, location, sticker, ...) still needs
// its id and sender so it can be deduplicated and answered politely.
const otherMessageSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  type: z.string(),
});

const webhookPayloadSchema = z.object({
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              value: z
                .object({
                  messages: z.array(z.unknown()).optional(),
                })
                .optional(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
});

// Translates a tapped button back into the plain words the user could have
// typed. The agent's confirm/cancel handling is entirely free-text-driven
// (ADR-0008), so a tap must become ordinary text rather than a new signal
// the orchestrator would have to learn about. An unrecognised button id
// falls back to its visible title, which is the closest thing to "what the
// user thinks they just said".
function buttonReplyToText(id: string, title: string): string {
  if (id === CONFIRM_BUTTON_ID) {
    return "yes, confirm";
  }
  if (id === CANCEL_BUTTON_ID) {
    return "no, cancel";
  }
  return title;
}

// Only this adapter's own confirm/cancel buttons carry an unambiguous
// decision; every other reply (including text that happens to read as
// agreement) is left for the model to interpret.
function buttonReplyToIntent(id: string): "confirm" | "cancel" | null {
  if (id === CONFIRM_BUTTON_ID) return "confirm";
  if (id === CANCEL_BUTTON_ID) return "cancel";
  return null;
}

/**
 * Reduces a raw Meta webhook payload to the messages this adapter can act
 * on. Returns an empty array for payloads that carry no messages at all
 * (delivery/read status callbacks, which Meta sends to the same endpoint),
 * and never throws on an unexpected shape — an unparseable entry is skipped
 * rather than failing the whole batch.
 */
export function normalizeInboundMessages(
  payload: unknown,
): NormalizedInbound[] {
  const parsed = webhookPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    return [];
  }

  const normalized: NormalizedInbound[] = [];

  for (const entry of parsed.data.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const rawMessage of change.value?.messages ?? []) {
        const asText = textMessageSchema.safeParse(rawMessage);
        if (asText.success) {
          normalized.push({
            kind: "message",
            eventId: asText.data.id,
            from: asText.data.from,
            text: asText.data.text.body,
            intent: null,
          });
          continue;
        }

        const asInteractive = interactiveMessageSchema.safeParse(rawMessage);
        if (asInteractive.success) {
          const { interactive } = asInteractive.data;
          const text =
            interactive.type === "button_reply"
              ? buttonReplyToText(
                  interactive.button_reply.id,
                  interactive.button_reply.title,
                )
              : // A list row is a disambiguation choice; its title is the
                // candidate name the user would otherwise have typed back.
                interactive.list_reply.title;

          normalized.push({
            kind: "message",
            eventId: asInteractive.data.id,
            from: asInteractive.data.from,
            text,
            intent:
              interactive.type === "button_reply"
                ? buttonReplyToIntent(interactive.button_reply.id)
                : null,
          });
          continue;
        }

        const asOther = otherMessageSchema.safeParse(rawMessage);
        if (asOther.success) {
          normalized.push({
            kind: "unsupported",
            eventId: asOther.data.id,
            from: asOther.data.from,
            messageType: asOther.data.type,
          });
        }
      }
    }
  }

  return normalized;
}
