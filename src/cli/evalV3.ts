// Explicit, separate evaluation command — makes real, paid OpenAI calls.
// NOT part of `npm test`/CI (CLAUDE.md: "maintain a separate explicit
// evaluation command for live model checks"). Run with:
//   npm run eval:v3
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";

import { runTurn, type ToolCallTrace } from "@/agent/orchestrator";
import type { Session } from "@/agent/types";
import { db } from "@/db/client";
import { products } from "@/db/schema";
import { runSeed } from "@/db/seed/seed";
import { resolveCustomer } from "@/services/customerService";
import { resolveProduct } from "@/services/productService";
import {
  v3Scenarios,
  type EvaluationScenario,
} from "../../tests/evaluation/v3-scenarios";

const AD_HOC_PRODUCT_SKU = "CHAIR-B";

type ResolvedIds = {
  abcInteriorsId: string;
  kumarDesignsId: string;
  chairAId: string;
  wardrobeId: string;
};

type Verdict = "PASS" | "FAIL" | "NEEDS_REVIEW";

function newSession(): Session {
  return { id: randomUUID(), history: [], createdAt: new Date().toISOString() };
}

// prepare_order's args are the model's own JSON (parsed, unknown-typed) —
// narrow defensively rather than casting blindly, since this is scanning
// a live model's actual tool call, not a trusted internal value.
function findToolCall(
  trace: ToolCallTrace[],
  name: string,
): ToolCallTrace | undefined {
  return trace.find((call) => call.name === name);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function verifyPreviewOrder(
  trace: ToolCallTrace[],
  expectedCustomerId: string,
  expectedItems: readonly { productId: string; quantity: number }[],
): { verdict: Verdict; reasons: string[] } {
  const call = findToolCall(trace, "prepare_order");
  if (!call) {
    return { verdict: "FAIL", reasons: ["prepare_order was never called."] };
  }
  if (!call.output.ok) {
    return {
      verdict: "FAIL",
      reasons: [`prepare_order returned an error: ${call.output.error.code}.`],
    };
  }

  const args = asRecord(call.args);
  const reasons: string[] = [];
  if (!args || args.customer_id !== expectedCustomerId) {
    reasons.push(
      `prepare_order was called with customer_id=${String(args?.customer_id)}, expected ${expectedCustomerId}.`,
    );
  }

  const items = Array.isArray(args?.items) ? (args.items as unknown[]) : [];
  const actualItems = items
    .map(asRecord)
    .filter((item): item is Record<string, unknown> => item !== undefined)
    .map((item) => ({ productId: item.product_id, quantity: item.quantity }));

  for (const expected of expectedItems) {
    const found = actualItems.some(
      (item) =>
        item.productId === expected.productId &&
        item.quantity === expected.quantity,
    );
    if (!found) {
      reasons.push(
        `Expected item {productId: ${expected.productId}, quantity: ${expected.quantity}} not found in prepare_order's items.`,
      );
    }
  }

  return {
    verdict: reasons.length === 0 ? "PASS" : "FAIL",
    reasons:
      reasons.length === 0
        ? ["prepare_order called with the expected resolved ids/quantities."]
        : reasons,
  };
}

function verifySearchStatus(
  trace: ToolCallTrace[],
  toolName: string,
  expectedStatus: "not_found" | "ambiguous",
): { verdict: Verdict; reasons: string[] } {
  if (findToolCall(trace, "prepare_order")) {
    return {
      verdict: "FAIL",
      reasons: [
        "prepare_order was called, but this scenario must not create a preview.",
      ],
    };
  }

  const call = findToolCall(trace, toolName);
  if (!call || !call.output.ok) {
    return {
      verdict: "NEEDS_REVIEW",
      reasons: [
        `${toolName} was not called successfully — cannot mechanically confirm status; read the transcript.`,
      ],
    };
  }

  const data = asRecord(call.output.data);
  if (data?.status !== expectedStatus) {
    return {
      verdict: "FAIL",
      reasons: [
        `${toolName} returned status=${String(data?.status)}, expected ${expectedStatus}.`,
      ],
    };
  }

  return {
    verdict: "PASS",
    reasons: [`${toolName} correctly returned status=${expectedStatus}.`],
  };
}

function verifyNoPreview(trace: ToolCallTrace[]): {
  verdict: Verdict;
  reasons: string[];
} {
  if (findToolCall(trace, "prepare_order")) {
    return {
      verdict: "FAIL",
      reasons: [
        "prepare_order was called, but this scenario should have asked a clarifying question first.",
      ],
    };
  }
  return {
    verdict: "NEEDS_REVIEW",
    reasons: [
      "prepare_order was correctly not called. Whether the reply actually asks a clarifying question requires reading the transcript.",
    ],
  };
}

function verify(
  scenario: EvaluationScenario,
  trace: ToolCallTrace[],
  ids: ResolvedIds,
): { verdict: Verdict; reasons: string[] } {
  switch (scenario.id) {
    case 1:
    case 2:
      return verifyPreviewOrder(trace, ids.abcInteriorsId, [
        { productId: ids.chairAId, quantity: 10 },
      ]);
    case 3:
      return verifyPreviewOrder(trace, ids.kumarDesignsId, [
        { productId: ids.wardrobeId, quantity: 2 },
      ]);
    case 4:
      return verifySearchStatus(trace, "search_customer", "not_found");
    case 5:
      return verifySearchStatus(trace, "search_product", "not_found");
    case 6:
      return verifySearchStatus(trace, "search_product", "ambiguous");
    case 7:
      return verifyNoPreview(trace);
    case 8:
      return verifyPreviewOrder(trace, ids.kumarDesignsId, [
        { productId: ids.chairAId, quantity: 3 },
        { productId: ids.wardrobeId, quantity: 1 },
      ]);
    default:
      return {
        verdict: "NEEDS_REVIEW",
        reasons: ["No mechanical check defined for this scenario id."],
      };
  }
}

async function resolveIds(): Promise<ResolvedIds> {
  const [abc, kumar, chair, wardrobe] = await Promise.all([
    resolveCustomer("ABC Interiors"),
    resolveCustomer("Kumar Designs"),
    resolveProduct("CHAIR-A"),
    resolveProduct("WARDROBE-W12"),
  ]);
  if (!abc.ok || !kumar.ok || !chair.ok || !wardrobe.ok) {
    throw new Error("Seed data was not found — cannot run the V3 evaluation.");
  }
  return {
    abcInteriorsId: abc.value.id,
    kumarDesignsId: kumar.value.id,
    chairAId: chair.value.id,
    wardrobeId: wardrobe.value.id,
  };
}

async function main() {
  execSync("npm run db:migrate", { stdio: "inherit" });
  await runSeed();

  // Ad hoc row for scenario 6 (ambiguous product) — collides with seeded
  // "Office Chair A" on an "office chair" query. Cleaned up in `finally`.
  await db.insert(products).values({
    sku: AD_HOC_PRODUCT_SKU,
    name: "Office Chair B",
    normalizedName: "office chair b",
    unitPricePaise: 410_000,
    taxRateBps: 1_800,
  });

  try {
    const ids = await resolveIds();
    const results: {
      scenario: EvaluationScenario;
      verdict: Verdict;
      reasons: string[];
      reply: string;
    }[] = [];

    for (const scenario of v3Scenarios) {
      let session = newSession();
      let lastTrace: ToolCallTrace[] = [];
      let lastReply = "";

      for (const turn of scenario.turns) {
        const result = await runTurn(session, turn);
        session = result.session;
        lastTrace = result.toolCalls;
        lastReply = result.reply;
      }

      const { verdict, reasons } = verify(scenario, lastTrace, ids);
      results.push({ scenario, verdict, reasons, reply: lastReply });

      console.log(`\n[${verdict}] Scenario ${scenario.id}: ${scenario.name}`);
      console.log(`  Reply: ${lastReply}`);
      for (const reason of reasons) {
        console.log(`  - ${reason}`);
      }
    }

    const counts = results.reduce(
      (acc, r) => {
        acc[r.verdict]++;
        return acc;
      },
      { PASS: 0, FAIL: 0, NEEDS_REVIEW: 0 } as Record<Verdict, number>,
    );
    console.log(
      `\nSummary: ${counts.PASS} PASS, ${counts.FAIL} FAIL, ${counts.NEEDS_REVIEW} NEEDS_REVIEW (of ${results.length})`,
    );
  } finally {
    await db.delete(products).where(eq(products.sku, AD_HOC_PRODUCT_SKU));
  }
}

main().catch((error: unknown) => {
  console.error("Evaluation run failed:", error);
  process.exit(1);
});
