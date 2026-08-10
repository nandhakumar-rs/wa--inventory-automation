import {
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { conversations } from "./conversations";

export const pendingActionType = pgEnum("pending_action_type", [
  "create_order",
  "generate_invoice",
  "create_customer",
  "apply_discount",
]);

export const pendingActionStatus = pgEnum("pending_action_status", [
  "pending",
  "executed",
  "cancelled",
  "expired",
]);

// Untyped at the schema layer on purpose — the exact shape per `type` is
// owned by pendingActionService.ts's versioned Zod schemas (schema code
// must not import from the service layer). `payload` always carries a
// `version` field so a future shape change can't silently misread an
// in-flight row.
export type PendingActionPayload = Record<string, unknown>;

export const pendingActions = pgTable(
  "pending_actions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id),
    type: pendingActionType("type").notNull(),
    payload: jsonb("payload").notNull().$type<PendingActionPayload>(),
    status: pendingActionStatus("status").notNull().default("pending"),
    // Handed unchanged to the deterministic executor (createOrder etc.) on
    // every confirm attempt, including repeats — see ADR-0002's idempotency
    // pattern, reused here rather than reinvented.
    idempotencyKey: text("idempotency_key").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    executedAt: timestamp("executed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("pending_actions_idempotency_key_idx").on(table.idempotencyKey),
    index("pending_actions_conversation_id_status_idx").on(
      table.conversationId,
      table.status,
    ),
  ],
);
