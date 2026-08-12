import { z } from "zod";

import { env } from "@/lib/env/env";

const verificationQuerySchema = z.object({
  "hub.mode": z.string(),
  "hub.verify_token": z.string(),
  "hub.challenge": z.string(),
});

/**
 * Implements Meta's GET webhook verification handshake: returns the
 * challenge string to echo back when the mode and verify token match, or
 * null when any parameter is missing or the token doesn't match.
 */
export function verifyWebhookChallenge(
  searchParams: URLSearchParams,
): string | null {
  const parsed = verificationQuerySchema.safeParse(
    Object.fromEntries(searchParams),
  );
  if (!parsed.success) {
    return null;
  }

  const mode = parsed.data["hub.mode"];
  const token = parsed.data["hub.verify_token"];
  const challenge = parsed.data["hub.challenge"];

  if (mode === "subscribe" && token === env.WHATSAPP_VERIFY_TOKEN) {
    return challenge;
  }

  return null;
}
