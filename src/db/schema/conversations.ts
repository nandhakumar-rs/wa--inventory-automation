import { pgTable, timestamp, uuid } from "drizzle-orm/pg-core";

// Deliberately minimal — channel-independent per PRD §11. A conversation is
// a bounded segment of activity (see messages.ts), not tied to any external
// identity (phone number etc.) yet; resolving that is V6's job.
export const conversations = pgTable("conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
