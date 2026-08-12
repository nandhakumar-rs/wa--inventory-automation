import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";

import { env } from "@/lib/env/env";
import { GET, POST } from "@/app/webhooks/whatsapp/route";

const WEBHOOK_URL = "http://localhost/webhooks/whatsapp";

function callGet(params: Record<string, string>): Promise<Response> {
  const url = new URL(WEBHOOK_URL);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return GET(new Request(url));
}

function signBody(rawBody: string): string {
  const hex = createHmac("sha256", env.WHATSAPP_APP_SECRET)
    .update(rawBody, "utf8")
    .digest("hex");
  return `sha256=${hex}`;
}

function callPost(
  rawBody: string,
  signatureHeader?: string,
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (signatureHeader !== undefined) {
    headers["X-Hub-Signature-256"] = signatureHeader;
  }
  return POST(
    new Request(WEBHOOK_URL, { method: "POST", headers, body: rawBody }),
  );
}

describe("GET /webhooks/whatsapp", () => {
  it("returns the hub.challenge with 200 when the verify token matches", async () => {
    const response = await callGet({
      "hub.mode": "subscribe",
      "hub.verify_token": env.WHATSAPP_VERIFY_TOKEN,
      "hub.challenge": "12345",
    });

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("12345");
  });

  it("returns 403 when the verify token does not match", async () => {
    const response = await callGet({
      "hub.mode": "subscribe",
      "hub.verify_token": "wrong-token",
      "hub.challenge": "12345",
    });

    expect(response.status).toBe(403);
  });

  it("returns 403 when required query parameters are missing", async () => {
    const response = await callGet({
      "hub.verify_token": env.WHATSAPP_VERIFY_TOKEN,
    });

    expect(response.status).toBe(403);
  });
});

describe("POST /webhooks/whatsapp", () => {
  it("accepts an arbitrary valid JSON payload with a correct signature and returns 200", async () => {
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [],
    });

    const response = await callPost(body, signBody(body));

    expect(response.status).toBe(200);
  });

  it("does not throw and still returns 200 for a correctly-signed malformed body", async () => {
    const body = "not valid json";

    const response = await callPost(body, signBody(body));

    expect(response.status).toBe(200);
  });

  it("does not throw and still returns 200 for a correctly-signed empty body", async () => {
    const response = await callPost("", signBody(""));

    expect(response.status).toBe(200);
  });

  it("returns 401 when the signature header is missing", async () => {
    const response = await callPost(JSON.stringify({ entry: [] }));

    expect(response.status).toBe(401);
  });

  it("returns 401 when the signature does not match the body", async () => {
    const response = await callPost(
      JSON.stringify({ entry: [] }),
      "sha256=0000000000000000000000000000000000000000000000000000000000000000",
    );

    expect(response.status).toBe(401);
  });

  it("returns 401 when the body was tampered with after signing", async () => {
    const signature = signBody(JSON.stringify({ entry: [] }));

    const response = await callPost(
      JSON.stringify({ entry: ["tampered"] }),
      signature,
    );

    expect(response.status).toBe(401);
  });
});
