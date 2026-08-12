import { z } from "zod";

import { err, ok, type Result } from "@/domain/errors";
import { env } from "@/lib/env/env";

import type { OutboundReply } from "./types";

// Meta's own documented ceilings. Exceeding any of them is a 400 from the
// Graph API, so the presentation layer degrades to plain text instead.
export const INTERACTIVE_BODY_MAX_CHARS = 1024;
export const BUTTON_TITLE_MAX_CHARS = 20;
export const LIST_ROW_TITLE_MAX_CHARS = 24;
export const MAX_BUTTONS = 3;
export const MAX_LIST_ROWS = 10;

const REQUEST_TIMEOUT_MS = 10_000;

const mediaUploadResponseSchema = z.object({ id: z.string().min(1) });

type GraphPayload = Record<string, unknown>;

function graphUrl(): string {
  return `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
}

// Single exit point to the Graph API. Every failure — non-2xx, network
// error, or timeout — becomes WHATSAPP_DELIVERY_FAILED rather than throwing,
// because a send failure must never unwind a business write that already
// succeeded (CLAUDE.md: channel failure and business success are separate
// states).
async function postToGraph(payload: GraphPayload): Promise<Result<void>> {
  try {
    const response = await fetch(graphUrl(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      // Status only — the Graph error body can echo message content, and
      // the Authorization header must never reach a log.
      return err(
        "WHATSAPP_DELIVERY_FAILED",
        `WhatsApp send failed with status ${response.status}.`,
      );
    }

    return ok(undefined);
  } catch (error) {
    return err(
      "WHATSAPP_DELIVERY_FAILED",
      error instanceof Error && error.name === "TimeoutError"
        ? "WhatsApp send timed out."
        : "WhatsApp send could not be completed.",
    );
  }
}

function toGraphPayload(to: string, reply: OutboundReply): GraphPayload {
  const base = { messaging_product: "whatsapp", to };

  switch (reply.kind) {
    case "text":
      return { ...base, type: "text", text: { body: reply.text } };
    case "buttons":
      return {
        ...base,
        type: "interactive",
        interactive: {
          type: "button",
          // Header/footer are omitted entirely when absent — Meta rejects
          // the message if either is present but empty.
          ...(reply.header
            ? { header: { type: "text", text: reply.header } }
            : {}),
          body: { text: reply.text },
          ...(reply.footer ? { footer: { text: reply.footer } } : {}),
          action: {
            buttons: reply.buttons.map((button) => ({
              type: "reply",
              reply: { id: button.id, title: button.title },
            })),
          },
        },
      };
    case "cta_url":
      return {
        ...base,
        type: "interactive",
        interactive: {
          type: "cta_url",
          body: { text: reply.text },
          action: {
            name: "cta_url",
            parameters: { display_text: reply.displayText, url: reply.url },
          },
        },
      };
    case "list":
      return {
        ...base,
        type: "interactive",
        interactive: {
          type: "list",
          body: { text: reply.text },
          action: {
            button: reply.buttonLabel,
            sections: [{ title: "Options", rows: reply.rows }],
          },
        },
      };
  }
}

// Marks the user's message read (blue ticks) and shows a "typing…" bubble
// while the model runs. A turn takes several seconds, and without this the
// user sees nothing at all in the meantime. Best-effort by design: the
// caller ignores the result, since failing to show a typing bubble must
// never affect whether the turn itself runs.
export async function sendReadReceiptWithTyping(
  messageId: string,
): Promise<Result<void>> {
  return postToGraph({
    messaging_product: "whatsapp",
    status: "read",
    message_id: messageId,
    typing_indicator: { type: "text" },
  });
}

export async function sendReply(
  to: string,
  reply: OutboundReply,
): Promise<Result<void>> {
  const sent = await postToGraph(toGraphPayload(to, reply));

  // An interactive message can still be rejected for a reason the
  // presentation layer could not foresee (an emoji pushing a title over its
  // limit, a temporarily disallowed message type). The words matter more
  // than the buttons, so retry once as plain text rather than losing the
  // agent's reply entirely.
  if (!sent.ok && reply.kind !== "text") {
    return postToGraph(toGraphPayload(to, { kind: "text", text: reply.text }));
  }

  return sent;
}

// Sends the invoice PDF as a real WhatsApp document. Meta fetches `link`
// itself, which is why PUBLIC_BASE_URL must be an internet-reachable HTTPS
// origin. Reuses the existing public token route rather than introducing a
// second way to serve invoice bytes.
export function invoicePdfUrl(pdfToken: string): string {
  return `${env.PUBLIC_BASE_URL}/api/invoices/${pdfToken}/pdf`;
}

// Uploads PDF bytes straight to Meta and returns the resulting media id.
// Preferred over sending a `link`: Meta fetching a URL requires this server
// to be publicly reachable (a live ngrok tunnel locally), whereas an upload
// carries the bytes in the request itself and cannot fail for that reason.
// Media ids are valid for 30 days, far longer than the send that follows.
async function uploadPdf(
  pdf: Buffer,
  filename: string,
): Promise<Result<string>> {
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", "application/pdf");
  form.append(
    "file",
    new Blob([new Uint8Array(pdf)], { type: "application/pdf" }),
    filename,
  );

  try {
    const response = await fetch(
      `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/media`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}` },
        body: form,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );

    if (!response.ok) {
      return err(
        "WHATSAPP_DELIVERY_FAILED",
        `WhatsApp media upload failed with status ${response.status}.`,
      );
    }

    const parsed = mediaUploadResponseSchema.safeParse(await response.json());
    if (!parsed.success) {
      return err(
        "WHATSAPP_DELIVERY_FAILED",
        "WhatsApp media upload returned an unexpected response.",
      );
    }

    return ok(parsed.data.id);
  } catch (error) {
    return err(
      "WHATSAPP_DELIVERY_FAILED",
      error instanceof Error && error.name === "TimeoutError"
        ? "WhatsApp media upload timed out."
        : "WhatsApp media upload could not be completed.",
    );
  }
}

// Uploads the rendered PDF, then sends it as a document attachment. The
// recipient sees a file, never a URL.
export async function sendInvoicePdfDocument(
  to: string,
  pdf: Buffer,
  filename: string,
): Promise<Result<void>> {
  const uploaded = await uploadPdf(pdf, filename);
  if (!uploaded.ok) {
    return uploaded;
  }

  return postToGraph({
    messaging_product: "whatsapp",
    to,
    type: "document",
    document: { id: uploaded.value, filename },
  });
}

export async function sendInvoiceDocument(
  to: string,
  pdfToken: string,
  filename: string,
): Promise<Result<void>> {
  return postToGraph({
    messaging_product: "whatsapp",
    to,
    type: "document",
    document: { link: invoicePdfUrl(pdfToken), filename },
  });
}

// Fallback for when the document send fails — Meta has to fetch the PDF
// itself for a document message, which can fail for reasons outside this
// app (unreachable tunnel, fetch timeout, size limits). A link button has
// no such dependency: the user's own browser fetches it on tap.
export async function sendInvoiceLink(
  to: string,
  pdfToken: string,
  invoiceNumber: string,
): Promise<Result<void>> {
  const url = invoicePdfUrl(pdfToken);
  return sendReply(to, {
    kind: "cta_url",
    // URL inlined so the plain-text degradation path still delivers it.
    text: `Invoice *${invoiceNumber}* is ready: ${url}`,
    displayText: "📄 View Invoice",
    url,
  });
}
