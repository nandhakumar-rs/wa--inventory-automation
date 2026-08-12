import { desc, eq, type InferSelectModel } from "drizzle-orm";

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

// The most recent conversation started by this WhatsApp number, regardless
// of age — the caller (conversationService) applies the same idle-timeout
// rule used for the CLI to decide whether to continue it or start fresh.
export async function findLatestByWhatsappPhone(
  client: DbClient,
  whatsappPhone: string,
): Promise<Conversation | null> {
  const [conversation] = await client
    .select()
    .from(conversations)
    .where(eq(conversations.whatsappPhone, whatsappPhone))
    .orderBy(desc(conversations.createdAt))
    .limit(1);

  return conversation ?? null;
}

export async function insert(
  client: DbClient,
  input: { whatsappPhone?: string } = {},
): Promise<Conversation> {
  const [conversation] = await client
    .insert(conversations)
    .values({ whatsappPhone: input.whatsappPhone ?? null })
    .returning();
  return conversation;
}
