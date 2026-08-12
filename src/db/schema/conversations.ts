import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

// A conversation is a bounded segment of activity (see messages.ts).
// `whatsappPhone` is the external identity V6 resolves an inbound webhook
// against; it stays nullable because the CLI simulator (V3/FR-9) creates
// conversations with no channel identity at all and must keep working
// unchanged. Business logic never reads this column — only the channel
// adapter's conversation lookup does.
export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    whatsappPhone: text("whatsapp_phone"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("conversations_whatsapp_phone_created_at_idx").on(
      table.whatsappPhone,
      table.createdAt,
    ),
  ],
);
