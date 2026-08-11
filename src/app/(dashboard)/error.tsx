"use client";

import { useEffect } from "react";

import { Button } from "@/components/ui/button";

// Error boundaries must be Client Components. Never renders error.message
// or a stack trace to the user (CLAUDE.md) — only Next.js's own opaque,
// safe correlation id (error.digest), which deliberately excludes the
// original message/stack in production builds.
export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Dashboard route error", error.digest ?? "(no digest)");
  }, [error]);

  return (
    <div className="flex flex-col items-start gap-3 py-12">
      <h1 className="font-heading text-xl font-semibold">
        Something went wrong
      </h1>
      <p className="text-sm text-muted-foreground">
        This page couldn&apos;t load right now. Try again, or check back in a
        moment.
      </p>
      <Button onClick={() => reset()}>Try again</Button>
    </div>
  );
}
