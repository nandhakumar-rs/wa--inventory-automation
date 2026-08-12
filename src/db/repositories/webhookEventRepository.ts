import { eq, type InferSelectModel } from "drizzle-orm";

import type { DbClient } from "@/db/client";
import { webhookEvents } from "@/db/schema";

export type WebhookEvent = InferSelectModel<typeof webhookEvents>;

// Atomic claim: inserts the row only if this eventId has never been seen.
// Returns the new row on a successful claim, or null when the unique index
// rejected it (meaning another delivery of the same Meta event already owns
// it). `onConflictDoNothing` + `returning()` makes this a single statement,
// so two concurrent retries cannot both claim the same event.
export async function claim(
  client: DbClient,
  eventId: string,
): Promise<WebhookEvent | null> {
  const [row] = await client
    .insert(webhookEvents)
    .values({ eventId })
    .onConflictDoNothing({ target: webhookEvents.eventId })
    .returning();

  return row ?? null;
}

export async function findByEventId(
  client: DbClient,
  eventId: string,
): Promise<WebhookEvent | null> {
  const [row] = await client
    .select()
    .from(webhookEvents)
    .where(eq(webhookEvents.eventId, eventId));

  return row ?? null;
}

// @internal — raw status update only. Called by webhookEventService once
// processing finishes (either outcome); do not call from elsewhere.
export async function updateStatus(
  client: DbClient,
  id: string,
  status: WebhookEvent["status"],
  processedAt?: Date,
): Promise<void> {
  await client
    .update(webhookEvents)
    .set({ status, processedAt })
    .where(eq(webhookEvents.id, id));
}
