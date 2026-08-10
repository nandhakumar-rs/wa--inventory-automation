import { eq, type InferSelectModel } from "drizzle-orm";

import type { DbClient } from "@/db/client";
import { conversations } from "@/db/schema";

export type Conversation = InferSelectModel<typeof conversations>;

export async function findById(
  client: DbClient,
  conversationId: string,
): Promise<Conversation | null> {
  const [conversation] = await client
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId));

  return conversation ?? null;
}

export async function insert(client: DbClient): Promise<Conversation> {
  const [conversation] = await client
    .insert(conversations)
    .values({})
    .returning();
  return conversation;
}
