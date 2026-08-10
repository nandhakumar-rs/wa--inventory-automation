import { db } from "@/db/client";
import * as conversationRepository from "@/db/repositories/conversationRepository";
import * as messageRepository from "@/db/repositories/messageRepository";
import { PENDING_ACTION_TTL_MS } from "@/services/pendingActionService";

// Deliberately not importing @/agent/types's Message — services must not
// depend on the agent layer (the dependency only ever runs the other way).
// This return shape structurally satisfies Message[] at the orchestrator
// call site without either layer naming the other.
type ConversationMessage = {
  role: "user" | "assistant";
  content: string;
  timestamp: string;
};

// One 15-minute constant, reused for two purposes (pending-action expiry
// and conversation idle-timeout), not two separately invented ones — see
// ADR-0008 decision 6 for why this is a single idle-timeout mechanism
// rather than also closing a conversation the instant an order is created.
const CONVERSATION_IDLE_TIMEOUT_MS = PENDING_ACTION_TTL_MS;

// Decides whether the caller continues its existing conversation or starts
// a fresh one: reused when non-null and its last message is within the idle
// window (or has no messages yet at all — nothing to be stale relative to);
// otherwise a new conversation row is created. Called once at the start of
// every runTurn() via the orchestrator's injected ConversationStore.
export async function resolveActiveConversation(
  currentConversationId: string | null,
): Promise<{ conversationId: string; history: ConversationMessage[] }> {
  if (currentConversationId) {
    const lastMessageAt = await messageRepository.findLastCreatedAt(
      db,
      currentConversationId,
    );
    const isStale =
      lastMessageAt !== null &&
      Date.now() - lastMessageAt.getTime() >= CONVERSATION_IDLE_TIMEOUT_MS;

    if (!isStale) {
      const rows = await messageRepository.findByConversationId(
        db,
        currentConversationId,
      );
      return {
        conversationId: currentConversationId,
        history: rows.map((row) => ({
          role: row.role,
          content: row.content,
          timestamp: row.createdAt.toISOString(),
        })),
      };
    }
  }

  const conversation = await conversationRepository.insert(db);
  return { conversationId: conversation.id, history: [] };
}

// Persists this turn's user/assistant text — the only two message roles
// ever stored (see agent/types.ts's MessageRole comment for why system/tool
// traffic never reaches here).
export async function appendConversationTurn(
  conversationId: string,
  userMessage: string,
  assistantReply: string,
): Promise<void> {
  await messageRepository.insert(db, {
    conversationId,
    role: "user",
    content: userMessage,
  });
  await messageRepository.insert(db, {
    conversationId,
    role: "assistant",
    content: assistantReply,
  });
}
