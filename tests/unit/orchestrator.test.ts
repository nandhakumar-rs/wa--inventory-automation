import type OpenAI from "openai";
import { z } from "zod";
import { describe, expect, it, vi } from "vitest";

import {
  runTurn,
  type ChatCompletionsClient,
  type ConversationStore,
} from "@/agent/orchestrator";
import type { Session } from "@/agent/types";
import type { ToolDefinition, ToolOutput } from "@/agent/tools/types";

function newSession(): Session {
  return { conversationId: null };
}

// In-memory fake — never touches the real database, per CLAUDE.md's "mock
// model/provider calls in automated tests." Mirrors conversationService.ts's
// real behavior just enough for these tests: reuses a supplied
// conversationId as-is, invents a fresh one when null, and records what
// gets appended so tests can assert persistence happened.
function fakeConversationStore(): ConversationStore & {
  appended: {
    conversationId: string;
    userMessage: string;
    assistantReply: string;
  }[];
} {
  let counter = 0;
  const appended: {
    conversationId: string;
    userMessage: string;
    assistantReply: string;
  }[] = [];

  return {
    appended,
    resolveActive: vi.fn(async (currentConversationId: string | null) => ({
      conversationId: currentConversationId ?? `conv-${++counter}`,
      history: [],
    })),
    appendTurn: vi.fn(async (conversationId, userMessage, assistantReply) => {
      appended.push({ conversationId, userMessage, assistantReply });
    }),
  };
}

function textResponse(content: string): OpenAI.ChatCompletion {
  return {
    id: "chatcmpl-test",
    object: "chat.completion",
    created: 0,
    model: "test-model",
    choices: [
      {
        index: 0,
        finish_reason: "stop",
        logprobs: null,
        message: {
          role: "assistant",
          content,
          refusal: null,
          tool_calls: undefined,
        },
      },
    ],
  } as OpenAI.ChatCompletion;
}

function toolCallResponse(name: string, args: unknown): OpenAI.ChatCompletion {
  return {
    id: "chatcmpl-test",
    object: "chat.completion",
    created: 0,
    model: "test-model",
    choices: [
      {
        index: 0,
        finish_reason: "tool_calls",
        logprobs: null,
        message: {
          role: "assistant",
          content: null,
          refusal: null,
          tool_calls: [
            {
              id: "call-1",
              type: "function",
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        },
      },
    ],
  } as OpenAI.ChatCompletion;
}

function fakeTool(name: string, output: ToolOutput): ToolDefinition {
  return {
    name,
    description: "fake tool",
    // A real (if trivial) Zod schema — z.toJSONSchema() needs genuine Zod
    // internals, not a hand-shaped object satisfying the same interface.
    inputSchema: z.record(z.string(), z.unknown()),
    execute: vi.fn().mockResolvedValue(output),
  };
}

describe("runTurn", () => {
  it("returns a content-only reply directly when the model calls no tool", async () => {
    const create = vi.fn().mockResolvedValue(textResponse("Hello there."));
    const client: ChatCompletionsClient = { chat: { completions: { create } } };
    const conversations = fakeConversationStore();

    const { reply, toolCalls, session } = await runTurn(newSession(), "hi", {
      client,
      tools: [],
      conversations,
    });

    expect(reply).toBe("Hello there.");
    expect(toolCalls).toHaveLength(0);
    expect(create).toHaveBeenCalledTimes(1);
    expect(session.conversationId).toBeTruthy();
    expect(conversations.appended).toEqual([
      {
        conversationId: session.conversationId,
        userMessage: "hi",
        assistantReply: "Hello there.",
      },
    ]);
  });

  it("dispatches a tool call, feeds the result back, and returns the follow-up reply", async () => {
    const tool = fakeTool("search_customer", {
      ok: true,
      data: {
        status: "unique",
        customer: { id: "cust-1", name: "ABC Interiors" },
      },
    });
    const create = vi
      .fn()
      .mockResolvedValueOnce(
        toolCallResponse("search_customer", { query: "ABC" }),
      )
      .mockResolvedValueOnce(textResponse("Found ABC Interiors."));
    const client: ChatCompletionsClient = { chat: { completions: { create } } };
    const conversations = fakeConversationStore();

    const { reply, toolCalls, session } = await runTurn(
      newSession(),
      "find ABC",
      { client, tools: [tool], conversations },
    );

    expect(reply).toBe("Found ABC Interiors.");
    expect(create).toHaveBeenCalledTimes(2);
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].name).toBe("search_customer");
    expect(tool.execute).toHaveBeenCalledWith(
      { query: "ABC" },
      { conversationId: session.conversationId },
    );
  });

  it("feeds back a structured error and never calls execute for an unknown tool name", async () => {
    const tool = fakeTool("search_customer", {
      ok: true,
      data: { status: "not_found" },
    });
    const create = vi
      .fn()
      .mockResolvedValueOnce(toolCallResponse("delete_everything", {}))
      .mockResolvedValueOnce(textResponse("I can't do that."));
    const client: ChatCompletionsClient = { chat: { completions: { create } } };
    const conversations = fakeConversationStore();

    const { reply, toolCalls } = await runTurn(newSession(), "do something", {
      client,
      tools: [tool],
      conversations,
    });

    expect(reply).toBe("I can't do that.");
    expect(tool.execute).not.toHaveBeenCalled();
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].output.ok).toBe(false);
    if (!toolCalls[0].output.ok) {
      expect(toolCalls[0].output.error.code).toBe("INVALID_TOOL_ARGUMENTS");
    }
  });

  it("returns the safe fallback reply, with no thrown exception, when the loop exceeds max iterations", async () => {
    const tool = fakeTool("search_customer", {
      ok: true,
      data: { status: "not_found" },
    });
    const create = vi
      .fn()
      .mockResolvedValue(
        toolCallResponse("search_customer", { query: "loop" }),
      );
    const client: ChatCompletionsClient = { chat: { completions: { create } } };
    const conversations = fakeConversationStore();

    const { reply } = await runTurn(newSession(), "loop forever", {
      client,
      tools: [tool],
      conversations,
    });

    expect(reply).toContain("problem processing that request");
    expect(create).toHaveBeenCalledTimes(6);
  });

  it("converts a thrown tool error into a safe TOOL_EXECUTION_FAILED result instead of crashing the turn", async () => {
    const tool = fakeTool("search_customer", { ok: true, data: {} });
    tool.execute = vi
      .fn()
      .mockRejectedValue(new Error("secret db failure detail"));
    const create = vi
      .fn()
      .mockResolvedValueOnce(
        toolCallResponse("search_customer", { query: "ABC" }),
      )
      .mockResolvedValueOnce(textResponse("Something went wrong."));
    const client: ChatCompletionsClient = { chat: { completions: { create } } };
    const conversations = fakeConversationStore();

    const { reply, toolCalls } = await runTurn(newSession(), "find ABC", {
      client,
      tools: [tool],
      conversations,
    });

    expect(reply).toBe("Something went wrong.");
    expect(reply).not.toContain("secret db failure detail");
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].output.ok).toBe(false);
    if (!toolCalls[0].output.ok) {
      expect(toolCalls[0].output.error.code).toBe("TOOL_EXECUTION_FAILED");
      expect(JSON.stringify(toolCalls[0].output)).not.toContain(
        "secret db failure detail",
      );
    }
  });

  it("returns the safe fallback reply, with no leaked error text, when the client call rejects", async () => {
    const create = vi
      .fn()
      .mockRejectedValue(new Error("secret upstream failure detail"));
    const client: ChatCompletionsClient = { chat: { completions: { create } } };
    const conversations = fakeConversationStore();

    const { reply } = await runTurn(newSession(), "hi", {
      client,
      tools: [],
      conversations,
    });

    expect(reply).toContain("problem processing that request");
    expect(reply).not.toContain("secret upstream failure detail");
  });

  it("reuses the same conversation id across turns when one is supplied", async () => {
    const create = vi.fn().mockResolvedValue(textResponse("ok"));
    const client: ChatCompletionsClient = { chat: { completions: { create } } };
    const conversations = fakeConversationStore();

    const first = await runTurn(newSession(), "hi", {
      client,
      tools: [],
      conversations,
    });
    const second = await runTurn(first.session, "again", {
      client,
      tools: [],
      conversations,
    });

    expect(second.session.conversationId).toBe(first.session.conversationId);
    expect(conversations.resolveActive).toHaveBeenNthCalledWith(
      2,
      first.session.conversationId,
    );
  });
});
