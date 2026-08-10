import { randomUUID } from "node:crypto";
import type OpenAI from "openai";
import { z } from "zod";
import { describe, expect, it, vi } from "vitest";

import { runTurn, type ChatCompletionsClient } from "@/agent/orchestrator";
import type { Session } from "@/agent/types";
import type { ToolDefinition, ToolOutput } from "@/agent/tools/types";

function newSession(): Session {
  return { id: randomUUID(), history: [], createdAt: new Date().toISOString() };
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

    const { reply, toolCalls, session } = await runTurn(newSession(), "hi", {
      client,
      tools: [],
    });

    expect(reply).toBe("Hello there.");
    expect(toolCalls).toHaveLength(0);
    expect(create).toHaveBeenCalledTimes(1);
    expect(session.history).toHaveLength(2);
    expect(session.history[0]).toMatchObject({ role: "user", content: "hi" });
    expect(session.history[1]).toMatchObject({
      role: "assistant",
      content: "Hello there.",
    });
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

    const { reply, toolCalls } = await runTurn(newSession(), "find ABC", {
      client,
      tools: [tool],
    });

    expect(reply).toBe("Found ABC Interiors.");
    expect(create).toHaveBeenCalledTimes(2);
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].name).toBe("search_customer");
    expect(tool.execute).toHaveBeenCalledWith({ query: "ABC" });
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

    const { reply, toolCalls } = await runTurn(newSession(), "do something", {
      client,
      tools: [tool],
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

    const { reply } = await runTurn(newSession(), "loop forever", {
      client,
      tools: [tool],
    });

    expect(reply).toContain("problem processing that request");
    expect(create).toHaveBeenCalledTimes(6);
  });

  it("returns the safe fallback reply, with no leaked error text, when the client call rejects", async () => {
    const create = vi
      .fn()
      .mockRejectedValue(new Error("secret upstream failure detail"));
    const client: ChatCompletionsClient = { chat: { completions: { create } } };

    const { reply } = await runTurn(newSession(), "hi", { client, tools: [] });

    expect(reply).toContain("problem processing that request");
    expect(reply).not.toContain("secret upstream failure detail");
  });
});
