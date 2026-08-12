import type OpenAI from "openai";

import type { ErrorCode } from "@/domain/errors";
import { env } from "@/lib/env/env";
import {
  appendConversationTurn,
  resolveActiveConversation,
} from "@/services/conversationService";
import { openaiClient } from "./openaiClient";
import { buildSystemPrompt } from "./systemPrompt";
import { toOpenAiTools, toolRegistry } from "./tools/registry";
import type { ToolContext, ToolDefinition, ToolOutput } from "./tools/types";
import type { Message, Session } from "./types";

// Worst realistic turn is a handful of tool hops (search, prepare/propose,
// confirm); this gives 2x headroom while still bounding a runaway loop.
const MAX_TOOL_ITERATIONS = 6;

const FALLBACK_REPLY =
  "Sorry, I ran into a problem processing that request. Please try again in a moment.";

export type ToolCallTrace = {
  name: string;
  args: unknown;
  output: ToolOutput;
};

// Narrower than the full OpenAI class so a test double only needs to
// implement this one method, not every property of the real SDK client.
export type ChatCompletionsClient = {
  chat: {
    completions: {
      create: (
        params: OpenAI.ChatCompletionCreateParamsNonStreaming,
      ) => Promise<OpenAI.ChatCompletion>;
    };
  };
};

// V4: conversation history moved out of the in-memory Session into
// conversations/messages (ADR-0008). This is the narrow interface runTurn
// depends on instead of importing @/db/* itself — the same pattern already
// used for `client` above and `tools` below. The real implementation
// (conversationService.ts) is only ever pulled in by defaultDeps, exactly
// like toolRegistry already transitively touches the database through the
// tool layer without orchestrator.ts's own code ever importing it directly.
export type ConversationStore = {
  resolveActive: (currentConversationId: string | null) => Promise<{
    conversationId: string;
    history: Message[];
  }>;
  appendTurn: (
    conversationId: string,
    userMessage: string,
    assistantReply: string,
  ) => Promise<void>;
};

export type RunTurnDeps = {
  client: ChatCompletionsClient;
  tools: readonly ToolDefinition[];
  conversations: ConversationStore;
};

const defaultDeps: RunTurnDeps = {
  client: openaiClient,
  tools: toolRegistry,
  conversations: {
    resolveActive: resolveActiveConversation,
    appendTurn: appendConversationTurn,
  },
};

function toChatMessage(message: Message): OpenAI.ChatCompletionMessageParam {
  return { role: message.role, content: message.content };
}

// Safe metadata only: which tool ran and whether it succeeded, never the
// arguments or result payload (those carry customer names, addresses, and
// money). Required by CLAUDE.md §6 — without it a tool that returns a
// domain error is completely invisible, since that path is handed back to
// the model rather than raised.
function logToolCall(
  conversationId: string,
  name: string,
  output: ToolOutput,
): void {
  console.log(
    JSON.stringify({
      level: "info",
      event: "tool_call",
      conversationId,
      tool: name,
      ok: output.ok,
      ...(output.ok ? {} : { code: output.error.code }),
    }),
  );
}

// Structured, safe-to-log failure record — never includes provider error
// text in anything returned to the user, only in this log line.
function logAgentFailure(
  conversationId: string,
  event: string,
  detail: unknown,
): void {
  const code: ErrorCode = "MODEL_UNAVAILABLE";
  console.error(
    JSON.stringify({
      level: "error",
      code,
      event,
      conversationId,
      detail: detail instanceof Error ? detail.message : String(detail),
    }),
  );
}

async function dispatchToolCall(
  call: OpenAI.ChatCompletionMessageToolCall,
  toolsByName: Map<string, ToolDefinition>,
  trace: ToolCallTrace[],
  context: ToolContext,
): Promise<ToolOutput> {
  if (call.type !== "function") {
    const output: ToolOutput = {
      ok: false,
      error: {
        code: "INVALID_TOOL_ARGUMENTS",
        message: "Unsupported tool call type.",
      },
    };
    trace.push({ name: "unknown", args: null, output });
    return output;
  }

  const tool = toolsByName.get(call.function.name);
  if (!tool) {
    const output: ToolOutput = {
      ok: false,
      error: {
        code: "INVALID_TOOL_ARGUMENTS",
        message: `Unknown tool: ${call.function.name}.`,
      },
    };
    trace.push({ name: call.function.name, args: null, output });
    return output;
  }

  let args: unknown;
  try {
    args = JSON.parse(call.function.arguments);
  } catch {
    const output: ToolOutput = {
      ok: false,
      error: {
        code: "INVALID_TOOL_ARGUMENTS",
        message: "Tool arguments were not valid JSON.",
      },
    };
    trace.push({ name: tool.name, args: call.function.arguments, output });
    return output;
  }

  // tool.execute() re-validates args against its own inputSchema — this
  // dispatch loop never trusts the model's JSON blindly. It can still throw
  // on a genuinely unexpected infrastructure failure (e.g. a lost DB
  // connection); that must become a safe tool-error result here, at the
  // outer boundary between tools and the model, rather than escaping this
  // loop and crashing the turn. See docs/dev-notes/v3.md.
  try {
    const output = await tool.execute(args, context);
    logToolCall(context.conversationId, tool.name, output);
    trace.push({ name: tool.name, args, output });
    return output;
  } catch (error) {
    logAgentFailure(
      context.conversationId,
      `tool_execute_threw:${tool.name}`,
      error,
    );
    const output: ToolOutput = {
      ok: false,
      error: {
        code: "TOOL_EXECUTION_FAILED",
        message: "Something went wrong while processing that request.",
      },
    };
    logToolCall(context.conversationId, tool.name, output);
    trace.push({ name: tool.name, args, output });
    return output;
  }
}

async function finalizeTurn(
  deps: RunTurnDeps,
  conversationId: string,
  userMessage: string,
  reply: string,
  toolCalls: ToolCallTrace[],
): Promise<{ session: Session; reply: string; toolCalls: ToolCallTrace[] }> {
  await deps.conversations.appendTurn(conversationId, userMessage, reply);
  return { session: { conversationId }, reply, toolCalls };
}

// The tool-calling round trip. Never imports @/db/* — everything it knows
// about the business domain comes through the tool registry (dispatched
// with a ToolContext, not a raw db handle), and everything it knows about
// conversation history comes through deps.conversations, both narrow
// interfaces standing between this function and the database. Tool-call and
// tool-result exchanges live only in `workingMessages` for the duration of
// this call; only the final user/assistant text is persisted, via
// deps.conversations.appendTurn.
export async function runTurn(
  session: Session,
  userMessage: string,
  // Partial so a caller can replace one dependency without restating the
  // others — the WhatsApp adapter swaps only `conversations` (to resolve by
  // phone number) and keeps the real client and tool registry.
  overrides: Partial<RunTurnDeps> = {},
): Promise<{ session: Session; reply: string; toolCalls: ToolCallTrace[] }> {
  const deps: RunTurnDeps = { ...defaultDeps, ...overrides };
  const { conversationId, history } = await deps.conversations.resolveActive(
    session.conversationId,
  );
  const context: ToolContext = { conversationId };

  const workingMessages: OpenAI.ChatCompletionMessageParam[] = [
    { role: "system", content: buildSystemPrompt() },
    ...history.map(toChatMessage),
    { role: "user", content: userMessage },
  ];

  const toolCalls: ToolCallTrace[] = [];
  const toolsByName = new Map(deps.tools.map((tool) => [tool.name, tool]));
  const openAiTools = toOpenAiTools(deps.tools);

  for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration++) {
    let response: OpenAI.ChatCompletion;
    try {
      response = await deps.client.chat.completions.create({
        model: env.OPENAI_MODEL,
        messages: workingMessages,
        tools: openAiTools,
        tool_choice: "auto",
      });
    } catch (error) {
      logAgentFailure(conversationId, "openai_call_failed", error);
      return finalizeTurn(
        deps,
        conversationId,
        userMessage,
        FALLBACK_REPLY,
        toolCalls,
      );
    }

    const responseMessage = response.choices[0]?.message;
    if (!responseMessage) {
      logAgentFailure(conversationId, "openai_empty_response", response);
      return finalizeTurn(
        deps,
        conversationId,
        userMessage,
        FALLBACK_REPLY,
        toolCalls,
      );
    }

    if (
      !responseMessage.tool_calls ||
      responseMessage.tool_calls.length === 0
    ) {
      const reply = responseMessage.content?.trim() || FALLBACK_REPLY;
      return finalizeTurn(deps, conversationId, userMessage, reply, toolCalls);
    }

    workingMessages.push({
      role: "assistant",
      content: responseMessage.content ?? null,
      tool_calls: responseMessage.tool_calls,
    });

    for (const call of responseMessage.tool_calls) {
      const output = await dispatchToolCall(
        call,
        toolsByName,
        toolCalls,
        context,
      );
      workingMessages.push({
        role: "tool",
        tool_call_id: call.id,
        content: JSON.stringify(output),
      });
    }
  }

  logAgentFailure(conversationId, "max_tool_iterations_exceeded", {
    iterations: MAX_TOOL_ITERATIONS,
  });
  return finalizeTurn(
    deps,
    conversationId,
    userMessage,
    FALLBACK_REPLY,
    toolCalls,
  );
}
