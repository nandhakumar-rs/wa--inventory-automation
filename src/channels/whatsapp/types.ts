// Button ids this adapter attaches to its own outbound confirm/cancel
// prompts, and recognises again on the way back in. Declared here (not in
// the agent layer) because they are a WhatsApp presentation detail: the
// orchestrator only ever sees the plain text they translate into.
export const CONFIRM_BUTTON_ID = "wa_confirm_action";
export const CANCEL_BUTTON_ID = "wa_cancel_action";

// One inbound WhatsApp message, reduced to what the orchestrator needs.
// `kind: "message"` always carries plain text — an interactive button/list
// reply has already been translated into the equivalent words the user
// could have typed, so nothing downstream knows or cares which it was
// (ADR-0010).
export type NormalizedInbound =
  | {
      kind: "message";
      eventId: string;
      from: string;
      text: string;
      // Set only when the user tapped one of this adapter's own
      // Confirm/Cancel buttons. A button press carries no ambiguity, so it
      // is executed deterministically rather than interpreted by the model
      // (ADR-0012). Typed text is always null, however affirmative it looks.
      intent: "confirm" | "cancel" | null;
    }
  | {
      kind: "unsupported";
      eventId: string;
      from: string;
      messageType: string;
    };

// What the adapter sends back. `text` is always the agent's own reply; the
// interactive variants only add tappable shortcuts for words the user could
// equally well type.
export type OutboundReply =
  | { kind: "text"; text: string }
  | {
      kind: "buttons";
      text: string;
      // Optional header (<=60 chars) and footer (<=60 chars) that frame the
      // body. Used to make the confirmation boundary explicit on previews.
      header?: string;
      footer?: string;
      buttons: readonly { id: string; title: string }[];
    }
  | {
      kind: "list";
      text: string;
      buttonLabel: string;
      rows: readonly { id: string; title: string }[];
    }
  | {
      // A single tappable link button. `text` must already contain the URL
      // so that degrading to plain text (see sendReply) still delivers it.
      kind: "cta_url";
      text: string;
      displayText: string;
      url: string;
    };
