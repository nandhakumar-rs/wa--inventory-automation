import { env } from "@/lib/env/env";

// Pre-flight check for a live WhatsApp demo: verifies the things that
// silently break between sessions (an expired 24h token, a rotated ngrok
// domain) *before* a recording starts, rather than discovering them as an
// unanswered message. Read-only — sends no WhatsApp messages.

const APP_TOKEN_SEPARATOR = "|";

type Check = { name: string; ok: boolean; detail: string };

const checks: Check[] = [];

function record(name: string, ok: boolean, detail: string): void {
  checks.push({ name, ok, detail });
}

async function checkToken(appId: string): Promise<void> {
  const appToken = `${appId}${APP_TOKEN_SEPARATOR}${env.WHATSAPP_APP_SECRET}`;
  const response = await fetch(
    `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/debug_token?input_token=${env.WHATSAPP_ACCESS_TOKEN}`,
    { headers: { Authorization: `Bearer ${appToken}` } },
  );
  const body: unknown = await response.json();
  const data =
    typeof body === "object" && body !== null && "data" in body
      ? (body as { data: Record<string, unknown> }).data
      : {};

  if (data.is_valid !== true) {
    record("access token", false, "invalid or expired — regenerate it");
    return;
  }

  const expiresAt = typeof data.expires_at === "number" ? data.expires_at : 0;
  if (expiresAt === 0) {
    record("access token", true, "valid, never expires");
    return;
  }

  const minutesLeft = Math.round((expiresAt * 1000 - Date.now()) / 60_000);
  const expiry = new Date(expiresAt * 1000).toLocaleTimeString();
  record(
    "access token",
    minutesLeft > 0,
    minutesLeft > 0
      ? `valid until ${expiry} (${minutesLeft} min left)${minutesLeft < 30 ? " — REFRESH BEFORE RECORDING" : ""}`
      : `expired at ${expiry}`,
  );
}

async function checkPhoneNumber(): Promise<void> {
  const response = await fetch(
    `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}?fields=display_phone_number,quality_rating`,
    { headers: { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}` } },
  );
  const body: unknown = await response.json();
  if (!response.ok || typeof body !== "object" || body === null) {
    record("sending number", false, "not reachable with this token");
    return;
  }

  const info = body as {
    display_phone_number?: string;
    quality_rating?: string;
  };
  record(
    "sending number",
    Boolean(info.display_phone_number),
    `${info.display_phone_number ?? "unknown"} (quality: ${info.quality_rating ?? "?"})`,
  );
}

async function checkSubscription(appId: string): Promise<void> {
  const appToken = `${appId}${APP_TOKEN_SEPARATOR}${env.WHATSAPP_APP_SECRET}`;
  const response = await fetch(
    `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${appId}/subscriptions`,
    { headers: { Authorization: `Bearer ${appToken}` } },
  );
  const body: unknown = await response.json();
  const entries =
    typeof body === "object" && body !== null && "data" in body
      ? ((body as { data: unknown[] }).data ?? [])
      : [];

  const waba = entries.find(
    (entry): entry is { callback_url?: string; fields?: { name: string }[] } =>
      typeof entry === "object" &&
      entry !== null &&
      (entry as { object?: string }).object === "whatsapp_business_account",
  );

  if (!waba) {
    record("webhook subscription", false, "app is not subscribed at all");
    return;
  }

  const hasMessages = (waba.fields ?? []).some(
    (field) => field.name === "messages",
  );
  record(
    "webhook subscription",
    hasMessages,
    hasMessages
      ? `messages subscribed -> ${waba.callback_url ?? "?"}`
      : "'messages' field NOT subscribed",
  );
}

// The tunnel domain changes on every ngrok restart, and the Meta callback
// URL has to be updated to match by hand.
async function checkTunnel(): Promise<string | null> {
  try {
    const response = await fetch("http://127.0.0.1:4040/api/tunnels", {
      signal: AbortSignal.timeout(3000),
    });
    const body = (await response.json()) as {
      tunnels?: { public_url?: string }[];
    };
    const url = body.tunnels?.find((tunnel) =>
      tunnel.public_url?.startsWith("https://"),
    )?.public_url;

    if (!url) {
      record("ngrok tunnel", false, "running but no HTTPS tunnel found");
      return null;
    }

    record("ngrok tunnel", true, url);
    return url;
  } catch {
    record("ngrok tunnel", false, "not running (start with: ngrok http 3000)");
    return null;
  }
}

async function checkWebhookReachable(tunnelUrl: string): Promise<void> {
  try {
    const response = await fetch(
      `${tunnelUrl}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(env.WHATSAPP_VERIFY_TOKEN)}&hub.challenge=preflight`,
      { signal: AbortSignal.timeout(8000) },
    );
    const text = await response.text();
    record(
      "webhook reachable",
      response.status === 200 && text === "preflight",
      response.status === 200 && text === "preflight"
        ? "GET verification succeeds through the tunnel"
        : `unexpected response (${response.status})`,
    );
  } catch {
    record(
      "webhook reachable",
      false,
      "no response — is `npm run dev` running?",
    );
  }
}

async function main(): Promise<void> {
  const appId = process.env.WHATSAPP_APP_ID ?? "";
  if (!appId) {
    console.error(
      "Set WHATSAPP_APP_ID in .env (Meta App Dashboard > Settings > Basic > App ID).",
    );
    process.exit(1);
  }

  await checkToken(appId);
  await checkPhoneNumber();
  await checkSubscription(appId);
  const tunnelUrl = await checkTunnel();
  if (tunnelUrl) {
    await checkWebhookReachable(tunnelUrl);
    if (!env.PUBLIC_BASE_URL.startsWith(tunnelUrl)) {
      // Only affects the cta_url fallback now that invoice PDFs are uploaded
      // as bytes, so this is a warning rather than a failure.
      record(
        "PUBLIC_BASE_URL",
        true,
        `stale (${env.PUBLIC_BASE_URL}) — only affects the invoice link fallback`,
      );
    }
  }

  console.log("");
  for (const check of checks) {
    console.log(
      `${check.ok ? "PASS" : "FAIL"}  ${check.name.padEnd(22)} ${check.detail}`,
    );
  }

  const failed = checks.filter((check) => !check.ok);
  console.log("");
  console.log(
    failed.length === 0
      ? "Ready to record."
      : `${failed.length} check(s) need attention before recording.`,
  );
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
