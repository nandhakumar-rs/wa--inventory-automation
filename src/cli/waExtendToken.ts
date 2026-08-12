import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { env } from "@/lib/env/env";

// Exchanges the short-lived (24h) WhatsApp access token currently in .env
// for a long-lived one (~60 days) and writes it back in place.
//
// Meta has no API that mints the *first* token — that requires a human
// action in the App Dashboard, because the token must carry a user
// identity (an app access token is rejected by the messaging API). This
// script only extends a token that already exists, which is the difference
// between refreshing daily and refreshing every two months.
//
// Usage: paste a fresh temporary token into .env, then `npm run wa:extend-token`.

const ENV_PATH = resolve(process.cwd(), ".env");
const TOKEN_KEY = "WHATSAPP_ACCESS_TOKEN";

type ExchangeResponse = {
  access_token?: string;
  expires_in?: number;
  error?: { message?: string; code?: number };
};

function replaceTokenInEnvFile(newToken: string): void {
  const original = readFileSync(ENV_PATH, "utf8");
  const pattern = new RegExp(`^${TOKEN_KEY}=.*$`, "m");

  if (!pattern.test(original)) {
    throw new Error(`${TOKEN_KEY} not found in ${ENV_PATH}`);
  }

  writeFileSync(
    ENV_PATH,
    original.replace(pattern, `${TOKEN_KEY}=${newToken}`),
  );
}

async function main(): Promise<void> {
  const appId = process.env.WHATSAPP_APP_ID ?? "";
  if (!appId) {
    console.error("Set WHATSAPP_APP_ID in .env first.");
    process.exit(1);
  }

  const url = new URL(
    `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/oauth/access_token`,
  );
  url.searchParams.set("grant_type", "fb_exchange_token");
  url.searchParams.set("client_id", appId);
  url.searchParams.set("client_secret", env.WHATSAPP_APP_SECRET);
  url.searchParams.set("fb_exchange_token", env.WHATSAPP_ACCESS_TOKEN);

  const response = await fetch(url);
  const body = (await response.json()) as ExchangeResponse;

  if (!response.ok || !body.access_token) {
    // The usual cause is that the token in .env has already expired — an
    // expired token cannot be exchanged, only replaced from the dashboard.
    console.error(
      `Exchange failed: ${body.error?.message ?? `HTTP ${response.status}`}`,
    );
    console.error(
      "Paste a fresh temporary token from Meta > WhatsApp > API Setup into .env, then re-run.",
    );
    process.exit(1);
  }

  replaceTokenInEnvFile(body.access_token);

  const days = body.expires_in
    ? Math.round(body.expires_in / 86_400)
    : undefined;
  console.log(
    `Long-lived token written to .env${days ? ` — valid for about ${days} days.` : "."}`,
  );
  console.log("Restart the dev server for it to take effect.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
