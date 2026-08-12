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

// Returns this conversation's history when it is still within the idle
// window (including when it has no messages yet — nothing to be stale
// relative to), or null when it has gone idle and the caller should start a
// fresh conversation instead. Shared by both resolvers below so the CLI and
// WhatsApp apply one identical staleness rule, not two similar ones.
async function loadHistoryIfActive(
  conversationId: string,
): Promise<ConversationMessage[] | null> {
  const lastMessageAt = await messageRepository.findLastCreatedAt(
    db,
    conversationId,
  );
  const isStale =
    lastMessageAt !== null &&
    Date.now() - lastMessageAt.getTime() >= CONVERSATION_IDLE_TIMEOUT_MS;

  if (isStale) {
    return null;
  }

  const rows = await messageRepository.findByConversationId(db, conversationId);
  return rows.map((row) => ({
    role: row.role,
    content: row.content,
    timestamp: row.createdAt.toISOString(),
  }));
}

// Decides whether the caller continues its existing conversation or starts
// a fresh one. Called once at the start of every runTurn() via the
// orchestrator's injected ConversationStore. Used by the CLI simulator,
// which tracks its own conversationId across turns.
export async function resolveActiveConversation(
  currentConversationId: string | null,
): Promise<{ conversationId: string; history: ConversationMessage[] }> {
  if (currentConversationId) {
    const history = await loadHistoryIfActive(currentConversationId);
    if (history !== null) {
      return { conversationId: currentConversationId, history };
    }
  }

  const conversation = await conversationRepository.insert(db);
  return { conversationId: conversation.id, history: [] };
}

// The WhatsApp equivalent: an inbound webhook carries no conversation id,
// only the sender's phone number, so continuity is resolved from that number
// instead. Applies the same idle-timeout rollover — a number that messages
// again after 15 minutes of silence starts a new conversation rather than
// resuming a stale one. New conversations record the phone number so the
// next inbound message can find them.
export async function resolveActiveConversationByWhatsappPhone(
  whatsappPhone: string,
): Promise<{ conversationId: string; history: ConversationMessage[] }> {
  const latest = await conversationRepository.findLatestByWhatsappPhone(
    db,
    whatsappPhone,
  );

  if (latest) {
    const history = await loadHistoryIfActive(latest.id);
    if (history !== null) {
      return { conversationId: latest.id, history };
    }
  }

  const conversation = await conversationRepository.insert(db, {
    whatsappPhone,
  });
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
