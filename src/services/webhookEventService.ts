import { db } from "@/db/client";
import * as webhookEventRepository from "@/db/repositories/webhookEventRepository";
import { err, ok, type Result } from "@/domain/errors";

// Claims a Meta webhook event for processing exactly once.
//
// Returns the internal webhook-event row id when this caller won the claim
// and should proceed, or WEBHOOK_EVENT_ALREADY_PROCESSED when another
// delivery of the same Meta event already claimed it. Callers must treat
// that error as "stop, but still answer Meta with 200" — a retry is not a
// failure, and re-answering with an error would only cause more retries.
export async function claimWebhookEvent(
  eventId: string,
): Promise<Result<{ webhookEventId: string }>> {
  const claimed = await webhookEventRepository.claim(db, eventId);
  if (!claimed) {
    return err(
      "WEBHOOK_EVENT_ALREADY_PROCESSED",
      "This webhook event has already been received.",
    );
  }

  return ok({ webhookEventId: claimed.id });
}

// Records the outcome of a claimed event. Deliberately separate from the
// claim so the unique-constraint guarantee holds from the moment processing
// starts, not only once it succeeds — a crash mid-processing leaves the row
// as 'received', which still (correctly) suppresses duplicate retries of a
// side effect that may already have happened.
export async function markWebhookEventProcessed(
  webhookEventId: string,
  outcome: "processed" | "failed",
): Promise<void> {
  await webhookEventRepository.updateStatus(
    db,
    webhookEventId,
    outcome,
    new Date(),
  );
}
