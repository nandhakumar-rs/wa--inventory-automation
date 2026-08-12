import { handleInboundEvent } from "@/channels/whatsapp/handleInboundEvent";
import { verifyWebhookChallenge } from "@/channels/whatsapp/webhookVerification";
import { verifyWebhookSignature } from "@/channels/whatsapp/webhookSignature";

// node:crypto is used for HMAC signature verification below.
export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url);
  const challenge = verifyWebhookChallenge(searchParams);

  if (challenge === null) {
    return new Response(null, { status: 403 });
  }

  return new Response(challenge, { status: 200 });
}

export async function POST(request: Request): Promise<Response> {
  // Signature must be checked against the unmodified raw body — read it as
  // text before any JSON parsing touches it.
  const rawBody = await request.text();
  const signatureHeader = request.headers.get("x-hub-signature-256");

  if (!verifyWebhookSignature(rawBody, signatureHeader)) {
    // Safe metadata only — never log the signature header or body content.
    console.error("[WhatsApp Webhook] Rejected event", {
      code: "WEBHOOK_SIGNATURE_INVALID",
    });
    return new Response(null, { status: 401 });
  }

  let payload: unknown = null;
  try {
    payload = JSON.parse(rawBody) as unknown;
  } catch {
    // A validly-signed body can still be malformed JSON; nothing to process,
    // but Meta still gets a 200 so it stops retrying an unusable payload.
    return new Response(null, { status: 200 });
  }

  // Processed inline rather than backgrounded: Meta retries an event it gets
  // no timely 200 for, and the webhook_events unique index is what makes
  // that retry safe. Returning 200 early and continuing work in a detached
  // promise would risk the runtime freezing the process mid-write.
  try {
    await handleInboundEvent(payload);
  } catch (error) {
    // handleInboundEvent already contains its own per-message error
    // handling; this is the last-resort boundary so an unexpected failure
    // still cannot turn into an endless Meta retry loop.
    console.error(
      JSON.stringify({
        level: "error",
        event: "whatsapp_webhook_unhandled",
        code: "TOOL_EXECUTION_FAILED",
        detail: error instanceof Error ? error.message : String(error),
      }),
    );
  }

  return new Response(null, { status: 200 });
}
