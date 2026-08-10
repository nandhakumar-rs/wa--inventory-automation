import type OpenAI from "openai";

import type { ErrorCode } from "@/domain/errors";
import { env } from "@/lib/env/env";
import { openaiClient } from "./openaiClient";
import { buildSystemPrompt } from "./systemPrompt";
import { toOpenAiTools, toolRegistry } from "./tools/registry";
import type { ToolDefinition, ToolOutput } from "./tools/types";
import type { Message, Session } from "./types";

// Worst realistic V3 turn is ~3 tool hops (search_customer, search_product,
// prepare_order); this gives 2x headroom while still bounding a runaway loop.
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

export type RunTurnDeps = {
  client: ChatCompletionsClient;
  tools: readonly ToolDefinition[];
};

const defaultDeps: RunTurnDeps = { client: openaiClient, tools: toolRegistry };

function toChatMessage(message: Message): OpenAI.ChatCompletionMessageParam {
  return { role: message.role, content: message.content };
}

// Structured, safe-to-log failure record — never includes provider error
// text in anything returned to the user, only in this log line.
function logAgentFailure(
  sessionId: string,
  event: string,
  detail: unknown,
): void {
  const code: ErrorCode = "MODEL_UNAVAILABLE";
  console.error(
    JSON.stringify({
      level: "error",
      code,
      event,
      sessionId,
      detail: detail instanceof Error ? detail.message : String(detail),
    }),
  );
}

async function dispatchToolCall(
  call: OpenAI.ChatCompletionMessageToolCall,
  toolsByName: Map<string, ToolDefinition>,
  trace: ToolCallTrace[],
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
  // dispatch loop never trusts the model's JSON blindly.
  const output = await tool.execute(args);
  trace.push({ name: tool.name, args, output });
  return output;
}

function finalizeTurn(
  session: Session,
  userMessage: string,
  reply: string,
  toolCalls: ToolCallTrace[],
): { session: Session; reply: string; toolCalls: ToolCallTrace[] } {
  const now = new Date().toISOString();
  const nextSession: Session = {
    ...session,
    history: [
      ...session.history,
      { role: "user", content: userMessage, timestamp: now },
      { role: "assistant", content: reply, timestamp: now },
    ],
  };
  return { session: nextSession, reply, toolCalls };
}

// The tool-calling round trip. Never imports @/db/* — everything it knows
// about the business domain comes through the tool registry, which is the
// only thing standing between this function and the database. Tool-call
// and tool-result exchanges live only in `workingMessages` for the
// duration of this call; only the final user/assistant text is written
// back to session.history.
export async function runTurn(
  session: Session,
  userMessage: string,
  deps: RunTurnDeps = defaultDeps,
): Promise<{ session: Session; reply: string; toolCalls: ToolCallTrace[] }> {
  const workingMessages: OpenAI.ChatCompletionMessageParam[] = [
    { role: "system", content: buildSystemPrompt() },
    ...session.history.map(toChatMessage),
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
      logAgentFailure(session.id, "openai_call_failed", error);
      return finalizeTurn(session, userMessage, FALLBACK_REPLY, toolCalls);
    }

    const responseMessage = response.choices[0]?.message;
    if (!responseMessage) {
      logAgentFailure(session.id, "openai_empty_response", response);
      return finalizeTurn(session, userMessage, FALLBACK_REPLY, toolCalls);
    }

    if (
      !responseMessage.tool_calls ||
      responseMessage.tool_calls.length === 0
    ) {
      const reply = responseMessage.content?.trim() || FALLBACK_REPLY;
      return finalizeTurn(session, userMessage, reply, toolCalls);
    }

    workingMessages.push({
      role: "assistant",
      content: responseMessage.content ?? null,
      tool_calls: responseMessage.tool_calls,
    });

    for (const call of responseMessage.tool_calls) {
      const output = await dispatchToolCall(call, toolsByName, toolCalls);
      workingMessages.push({
        role: "tool",
        tool_call_id: call.id,
        content: JSON.stringify(output),
      });
    }
  }

  logAgentFailure(session.id, "max_tool_iterations_exceeded", {
    iterations: MAX_TOOL_ITERATIONS,
  });
  return finalizeTurn(session, userMessage, FALLBACK_REPLY, toolCalls);
}
