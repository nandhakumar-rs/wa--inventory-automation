import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  OPENAI_API_KEY: z.string().min(1, "OPENAI_API_KEY is required"),
  // No hardcoded default — PRD requires the model to be a deliberate,
  // explicit choice via environment configuration, not a silent fallback.
  OPENAI_MODEL: z.string().min(1, "OPENAI_MODEL is required"),
  // Shared secret for Meta's GET webhook verification handshake — chosen
  // locally by the developer, entered identically in the Meta App Dashboard.
  WHATSAPP_VERIFY_TOKEN: z.string().min(1, "WHATSAPP_VERIFY_TOKEN is required"),
  // Meta App Dashboard's "App secret" — used to verify the X-Hub-Signature-256
  // HMAC on every inbound webhook POST, never sent anywhere.
  WHATSAPP_APP_SECRET: z.string().min(1, "WHATSAPP_APP_SECRET is required"),
  // Graph API bearer token used to send outbound messages. Server-side only.
  WHATSAPP_ACCESS_TOKEN: z.string().min(1, "WHATSAPP_ACCESS_TOKEN is required"),
  // The sending number's id from the Meta dashboard (not the phone number).
  WHATSAPP_PHONE_NUMBER_ID: z
    .string()
    .min(1, "WHATSAPP_PHONE_NUMBER_ID is required"),
  // Graph API version, explicit rather than defaulted so an upgrade is a
  // deliberate configuration change with a visible blast radius.
  WHATSAPP_API_VERSION: z.string().min(1, "WHATSAPP_API_VERSION is required"),
  // Public HTTPS origin Meta can reach (the ngrok URL locally). Used to build
  // the invoice-PDF link sent as a WhatsApp document — Meta fetches that URL
  // itself, so localhost will not work.
  PUBLIC_BASE_URL: z.url("PUBLIC_BASE_URL must be a valid URL"),
});

// Parsed once at import time so misconfiguration fails fast at startup
// instead of surfacing as an obscure error deep inside a request.
export const env = envSchema.parse(process.env);
