import {
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const webhookEventStatus = pgEnum("webhook_event_status", [
  "received",
  "processed",
  "failed",
]);

// PRD §9's "Webhook event" entity. Meta retries a webhook whenever it does
// not get a fast 200 — including while the first delivery is still being
// processed — so `eventId` (Meta's own `wamid` message id) carries a UNIQUE
// index. That index, not any in-memory check, is what makes retries safe:
// the second insert loses the race at the database level and its caller
// skips processing entirely. See CLAUDE.md's "enforce idempotency with a
// database constraint" rule.
export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: text("event_id").notNull(),
    status: webhookEventStatus("status").notNull().default("received"),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [uniqueIndex("webhook_events_event_id_idx").on(table.eventId)],
);
