import { createHmac, timingSafeEqual } from "node:crypto";

import { env } from "@/lib/env/env";

const SIGNATURE_PREFIX = "sha256=";

/**
 * Verifies Meta's X-Hub-Signature-256 header against the unmodified raw
 * request body, per WhatsApp Cloud API's webhook signing scheme: an
 * HMAC-SHA256 of the raw body, keyed with the app secret, hex-encoded and
 * prefixed with "sha256=".
 */
export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
): boolean {
  if (
    signatureHeader === null ||
    !signatureHeader.startsWith(SIGNATURE_PREFIX)
  ) {
    return false;
  }

  const receivedHex = signatureHeader.slice(SIGNATURE_PREFIX.length);
  const expectedHex = createHmac("sha256", env.WHATSAPP_APP_SECRET)
    .update(rawBody, "utf8")
    .digest("hex");

  const received = Buffer.from(receivedHex, "hex");
  const expected = Buffer.from(expectedHex, "hex");

  // Different-length buffers would throw in timingSafeEqual; treat as a
  // simple mismatch instead of letting the comparison itself fail unsafely.
  if (received.length !== expected.length) {
    return false;
  }

  return timingSafeEqual(received, expected);
}
