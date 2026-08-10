import { asc, desc, eq, type InferSelectModel } from "drizzle-orm";

import type { DbClient } from "@/db/client";
import { messages } from "@/db/schema";

export type Message = InferSelectModel<typeof messages>;

export async function insert(
  client: DbClient,
  input: {
    conversationId: string;
    role: "user" | "assistant";
    content: string;
  },
): Promise<Message> {
  const [message] = await client.insert(messages).values(input).returning();
  return message;
}

export async function findByConversationId(
  client: DbClient,
  conversationId: string,
): Promise<Message[]> {
  return client
    .select()
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(asc(messages.createdAt));
}

// Cheap "is this conversation still active" check — used by the
// idle-timeout rollover decision instead of pulling every message just to
// read the last one.
export async function findLastCreatedAt(
  client: DbClient,
  conversationId: string,
): Promise<Date | null> {
  const [row] = await client
    .select({ createdAt: messages.createdAt })
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(desc(messages.createdAt))
    .limit(1);

  return row?.createdAt ?? null;
}
