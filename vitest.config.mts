import path from "node:path";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    setupFiles: ["./tests/setup.ts"],
    testTimeout: 15_000,
    // Integration tests share one local Postgres instance (no TEST_DATABASE_URL
    // yet) and some insert/clean up ad hoc rows — running files in parallel
    // would let one file's cleanup race another file's row-count assertions.
    fileParallelism: false,
  },
});
