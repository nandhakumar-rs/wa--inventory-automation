# WhatsApp Business Operations Agent

See `docs/product-prd.md` for product scope and `CLAUDE.md` for engineering rules.

## Local development

```bash
npm install
npm run db:up        # start local Postgres
npm run db:migrate
npm run dev           # starts the Next.js dev server, default port 3000
```

Copy `.env.example` to `.env` and fill in every value — startup validation
fails fast if any are missing. The WhatsApp ones:

| Variable                   | Where it comes from                                              |
| -------------------------- | ---------------------------------------------------------------- |
| `WHATSAPP_VERIFY_TOKEN`    | Any random string you choose; enter the same one in Meta         |
| `WHATSAPP_APP_SECRET`      | Meta App Dashboard → Settings → Basic → App secret               |
| `WHATSAPP_ACCESS_TOKEN`    | Meta → WhatsApp → API Setup → access token                       |
| `WHATSAPP_PHONE_NUMBER_ID` | Meta → WhatsApp → API Setup → Phone number ID                    |
| `WHATSAPP_API_VERSION`     | Graph API version, e.g. `v21.0`                                  |
| `PUBLIC_BASE_URL`          | Your current ngrok HTTPS URL (Meta fetches invoice PDFs from it) |

The placeholders in `.env.example` let the app boot and the test suite run,
but real Meta traffic needs the real values.

## Exposing the local backend to Meta with ngrok

Meta needs a public HTTPS URL to call your local webhook. [ngrok](https://ngrok.com)
is not a project dependency — install it separately and run it against
whichever port `npm run dev` is actually using (it defaults to 3000, but
picks the next free port if 3000 is already in use — check the terminal
output):

```bash
ngrok http 3000
```

ngrok prints a forwarding URL such as `https://<ngrok-domain>.ngrok-free.app`.
Your Meta webhook callback URL is then:

```text
https://<ngrok-domain>.ngrok-free.app/webhooks/whatsapp
```

**Restarting ngrok generates a new domain.** Every time you restart it,
update the Callback URL in the Meta App Dashboard to match the new domain,
then re-verify the webhook.

## Configuring the webhook in Meta

In the Meta App Dashboard, under WhatsApp → Configuration → Webhook:

- **Callback URL**: `https://<ngrok-domain>.ngrok-free.app/webhooks/whatsapp`
- **Verify token**: the same value you put in `WHATSAPP_VERIFY_TOKEN` in `.env`

Meta signs every POST with your app's real App secret. Make sure
`WHATSAPP_APP_SECRET` in `.env` is set to that real value (not the
placeholder) before pointing a real Meta webhook here — otherwise every
inbound event will be rejected with `401`.

Meta calls `GET /webhooks/whatsapp` once to verify the callback URL, then
calls `POST /webhooks/whatsapp` for each event once you subscribe to a
webhook field (e.g. `messages`).

## Testing the webhook locally before touching Meta

With the dev server running, verify the GET handshake yourself first:

```bash
curl "http://localhost:3000/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=<your WHATSAPP_VERIFY_TOKEN>&hub.challenge=12345"
# expect: 200, body "12345"

curl "http://localhost:3000/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345"
# expect: 403
```

Then confirm POST events reach the backend. Every POST must carry a valid
`X-Hub-Signature-256` header — an HMAC-SHA256 of the exact raw body, keyed
with `WHATSAPP_APP_SECRET`, hex-encoded and prefixed with `sha256=`:

```bash
BODY='{"object":"whatsapp_business_account","entry":[]}'
SECRET=$(grep '^WHATSAPP_APP_SECRET=' .env | cut -d= -f2)
SIG="sha256=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/^.* //')"

curl -X POST http://localhost:3000/webhooks/whatsapp \
  -H "Content-Type: application/json" \
  -H "X-Hub-Signature-256: $SIG" \
  -d "$BODY"
# expect: 200 (an empty entry list means there is nothing to process)

curl -X POST http://localhost:3000/webhooks/whatsapp \
  -H "Content-Type: application/json" \
  -d "$BODY"
# expect: 401 (missing signature)
```

## What happens when a message arrives

A verified inbound message is deduplicated against the `webhook_events`
table (Meta retries anything it doesn't get a fast 200 for), matched to a
conversation by the sender's phone number, and run through the **same
orchestrator, tools, and system prompt** the CLI simulator uses. The reply
goes back as WhatsApp text, and:

- after an order/customer/invoice preview, **Confirm / Cancel buttons** are
  attached — tapping one is identical to typing "yes" or "cancel";
- when a customer or product name is ambiguous, the candidates come back as
  a **tappable list** — picking a row is identical to typing that name;
- when an invoice is confirmed, the **PDF is delivered as a document**.

WhatsApp Flows are deliberately not used — see
`docs/decisions/ADR-0010-whatsapp-interactive-messages.md`. Interactive
replies are translated back into plain text at the channel boundary, so the
agent never has to know the difference.

Current status and known limitations are in `docs/dev-notes/v6.md`. The main
one: this has not yet been round-tripped through a real phone, which is what
V6's exit check requires.
