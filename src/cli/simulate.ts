import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";

import { runTurn } from "@/agent/orchestrator";
import type { Session } from "@/agent/types";

// Pure I/O and session bookkeeping — no order/invoice logic lives here.
// Exercises the same orchestrator a future WhatsApp adapter (V6) will call.
function newSession(): Session {
  return { id: randomUUID(), history: [], createdAt: new Date().toISOString() };
}

async function main() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let session = newSession();

  console.log("WhatsApp Business Agent simulator.");
  console.log("Commands: /reset to start a new conversation, /exit to quit.\n");

  for (;;) {
    let rawLine: string;
    try {
      rawLine = await rl.question("you> ");
    } catch (error) {
      // Input stream closed (e.g. piped stdin reached EOF) — exit quietly
      // instead of crashing on the next question() call.
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "ERR_USE_AFTER_CLOSE"
      ) {
        break;
      }
      throw error;
    }
    const line = rawLine.trim();

    if (line === "/exit") {
      break;
    }
    if (line === "/reset") {
      session = newSession();
      console.log("(session reset)\n");
      continue;
    }
    if (line === "") {
      continue;
    }

    const result = await runTurn(session, line);
    session = result.session;
    console.log(`agent> ${result.reply}\n`);
  }

  rl.close();
}

main();
