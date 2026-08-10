import { and, desc, eq, type InferSelectModel } from "drizzle-orm";

import type { DbClient } from "@/db/client";
import { pendingActions, type PendingActionPayload } from "@/db/schema";

export type PendingAction = InferSelectModel<typeof pendingActions>;

export async function findById(
  client: DbClient,
  pendingActionId: string,
): Promise<PendingAction | null> {
  const [row] = await client
    .select()
    .from(pendingActions)
    .where(eq(pendingActions.id, pendingActionId));

  return row ?? null;
}

// Returns the single most recent pending_action row for this conversation,
// of ANY status — deliberately not filtered to status='pending'. The
// service layer needs to see 'executed'/'cancelled'/'expired' rows too, to
// tell "nothing was ever proposed" (null) apart from "the last thing was
// already executed"/"already expired" (a real row with that status), which
// map to different PRD error codes. Expiry itself is decided by the caller
// comparing expiresAt against now (lazy expiry; nothing flips status on a
// timer). A conversation's pending actions of any type are ordered together
// since "latest" is what a plain "yes"/"no" reply should act on, regardless
// of which type it was.
export async function findLatest(
  client: DbClient,
  conversationId: string,
): Promise<PendingAction | null> {
  const [row] = await client
    .select()
    .from(pendingActions)
    .where(eq(pendingActions.conversationId, conversationId))
    .orderBy(desc(pendingActions.createdAt))
    .limit(1);

  return row ?? null;
}

// Finds the most recently executed pending action of a specific type for
// this conversation — used by preparePendingInvoiceForLastOrder to find
// "the order this conversation most recently created" without the model
// ever having to supply a raw order id (same no-id principle as
// findLatest/confirm/cancel). Unlike findLatest, this is intentionally
// type- and status-scoped: a discount confirmed after an order shouldn't
// hide that order from "generate an invoice for it" just because it's now
// the more recent pending_actions row.
export async function findLatestExecutedByType(
  client: DbClient,
  conversationId: string,
  type: PendingAction["type"],
): Promise<PendingAction | null> {
  const [row] = await client
    .select()
    .from(pendingActions)
    .where(
      and(
        eq(pendingActions.conversationId, conversationId),
        eq(pendingActions.type, type),
        eq(pendingActions.status, "executed"),
      ),
    )
    .orderBy(desc(pendingActions.createdAt))
    .limit(1);

  return row ?? null;
}

// @internal — raw insert only, no validation (that's
// pendingActionService.preparePendingAction's job). Do not call from
// application code outside pendingActionService.ts.
export async function insert(
  client: DbClient,
  input: {
    conversationId: string;
    type: PendingAction["type"];
    payload: PendingActionPayload;
    idempotencyKey: string;
    expiresAt: Date;
  },
): Promise<PendingAction> {
  const [row] = await client.insert(pendingActions).values(input).returning();
  return row;
}

// @internal — raw status update only, no transition-validity checks (that's
// pendingActionService.ts's job). Do not call from application code outside
// pendingActionService.ts.
export async function updateStatus(
  client: DbClient,
  pendingActionId: string,
  status: PendingAction["status"],
  executedAt?: Date,
): Promise<PendingAction | null> {
  const [row] = await client
    .update(pendingActions)
    .set({ status, executedAt, updatedAt: new Date() })
    .where(eq(pendingActions.id, pendingActionId))
    .returning();

  return row ?? null;
}
