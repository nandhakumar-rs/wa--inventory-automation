import { z } from "zod";

import type { ToolCallTrace } from "@/agent/orchestrator";

import {
  BUTTON_TITLE_MAX_CHARS,
  INTERACTIVE_BODY_MAX_CHARS,
  LIST_ROW_TITLE_MAX_CHARS,
  MAX_LIST_ROWS,
} from "./sendMessage";
import {
  CANCEL_BUTTON_ID,
  CONFIRM_BUTTON_ID,
  type OutboundReply,
} from "./types";

// Tools whose success means "a preview is now waiting for a yes/no", i.e.
// exactly the moment reply buttons help. Kept as a list here rather than
// asking the database, because runTurn already told us what happened this
// turn — this layer only presents, it never re-decides anything.
// Each preview tool gets its own header so the user can see at a glance
// which of the three writes they are about to authorise.
const PREVIEW_HEADERS: Readonly<Record<string, string>> = {
  prepare_order: "Order preview",
  propose_customer: "New customer preview",
  propose_invoice: "Invoice preview",
};

// Same headers keyed by the pending action's own type, for when the pending
// state — rather than this turn's tool calls — is what tells us something is
// awaiting confirmation.
const PENDING_TYPE_HEADERS: Readonly<Record<string, string>> = {
  create_order: "Order preview",
  create_customer: "New customer preview",
  generate_invoice: "Invoice preview",
};

const PREVIEW_TOOL_NAMES = new Set(Object.keys(PREVIEW_HEADERS));

// States the confirmation boundary in the message itself — this prompt
// gates a real, permanent write, so it should never look like small talk.
const PREVIEW_FOOTER = "Nothing is created until you confirm";

const SEARCH_TOOL_NAMES = new Set(["search_customer", "search_product"]);

// Only the two fields needed to render a row; the model gets the full
// candidate objects, the user only ever needs something tappable.
const ambiguousDataSchema = z.object({
  status: z.literal("ambiguous"),
  candidates: z.array(z.object({ id: z.string(), name: z.string() })).min(1),
});

function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

// Finds the last ambiguous search result of the turn, if the turn ended
// without the agent moving on to something else.
function findAmbiguousCandidates(
  toolCalls: readonly ToolCallTrace[],
): { id: string; name: string }[] | null {
  for (let index = toolCalls.length - 1; index >= 0; index--) {
    const call = toolCalls[index];
    if (!SEARCH_TOOL_NAMES.has(call.name) || !call.output.ok) {
      continue;
    }

    const parsed = ambiguousDataSchema.safeParse(call.output.data);
    return parsed.success ? parsed.data.candidates : null;
  }

  return null;
}

// Returns the name of the preview tool still awaiting confirmation at the
// end of this turn, or null. A confirm/cancel later in the same turn
// consumes the preview, so only the tail of the turn matters.
function findFreshPreviewTool(
  toolCalls: readonly ToolCallTrace[],
): string | null {
  for (let index = toolCalls.length - 1; index >= 0; index--) {
    const call = toolCalls[index];
    if (
      call.name === "confirm_pending_action" ||
      call.name === "cancel_pending_action"
    ) {
      return null;
    }
    if (PREVIEW_TOOL_NAMES.has(call.name) && call.output.ok) {
      return call.name;
    }
  }

  return null;
}

/**
 * Chooses how to present the agent's reply on WhatsApp. The reply text is
 * never altered — interactive variants only add tappable shortcuts for
 * words the user could equally well type (ADR-0010), and anything that
 * would exceed Meta's interactive-message limits falls back to plain text.
 */
export function buildOutboundReply(
  replyText: string,
  toolCalls: readonly ToolCallTrace[],
  // The real, database-backed pending state. Takes precedence over the tool
  // trace: a turn where the model fabricated success ran no preview tool,
  // yet the action is still open and the user needs a way to complete it.
  openPendingAction: { type: string } | null = null,
): OutboundReply {
  const previewTool = findFreshPreviewTool(toolCalls);
  const header = previewTool
    ? PREVIEW_HEADERS[previewTool]
    : openPendingAction
      ? PENDING_TYPE_HEADERS[openPendingAction.type]
      : undefined;
  const awaitingConfirmation = Boolean(previewTool ?? openPendingAction);

  const plain: OutboundReply = {
    kind: "text",
    // Buttons and footers only exist on interactive messages, so when the
    // reply is too long for one the same statement is appended to the body
    // rather than silently dropped.
    text: awaitingConfirmation
      ? `${replyText}\n\n${PREVIEW_FOOTER}.`
      : replyText,
  };

  // Interactive messages have a much smaller body limit than plain text;
  // truncating the agent's actual words to fit would be worse than losing
  // the buttons.
  if (replyText.length > INTERACTIVE_BODY_MAX_CHARS) {
    return plain;
  }

  if (awaitingConfirmation) {
    return {
      kind: "buttons",
      text: replyText,
      header,
      footer: PREVIEW_FOOTER,
      buttons: [
        {
          id: CONFIRM_BUTTON_ID,
          title: truncate("Confirm", BUTTON_TITLE_MAX_CHARS),
        },
        {
          id: CANCEL_BUTTON_ID,
          title: truncate("Cancel", BUTTON_TITLE_MAX_CHARS),
        },
      ],
    };
  }

  const candidates = findAmbiguousCandidates(toolCalls);
  if (candidates && candidates.length <= MAX_LIST_ROWS) {
    return {
      kind: "list",
      text: replyText,
      buttonLabel: "Choose",
      rows: candidates.map((candidate) => ({
        id: candidate.id,
        title: truncate(candidate.name, LIST_ROW_TITLE_MAX_CHARS),
      })),
    };
  }

  return plain;
}
