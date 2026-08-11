"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// Invented, documented constant — same pattern as MAX_TOOL_ITERATIONS/
// PENDING_ACTION_TTL_MS elsewhere in this codebase. Bounds how quickly a
// record created by a separate process (the CLI simulator/agent) becomes
// visible here — PRD FR-7's "reflect new orders/invoices without a manual
// page refresh." router.refresh() re-runs this route's Server Components,
// re-fetching from Postgres; no client-side data-fetching library or extra
// API routes needed.
const AUTO_REFRESH_INTERVAL_MS = 5_000;

export function AutoRefresh() {
  const router = useRouter();

  useEffect(() => {
    const id = setInterval(() => router.refresh(), AUTO_REFRESH_INTERVAL_MS);
    return () => clearInterval(id);
  }, [router]);

  return null;
}
