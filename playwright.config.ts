import { defineConfig, devices } from "@playwright/test";

// Playwright, like tsx and Vitest, does not auto-load .env files — same
// approach as tests/setup.ts, so test files that import server-side code
// (@/db/client -> @/lib/env/env) don't fail on missing DATABASE_URL, etc.
process.loadEnvFile();

// New in V5 — PRD's tech stack table calls for Playwright "introduced only
// when the dashboard exists." Runs against a real `next dev` server and the
// same local Postgres the rest of the suite uses (not a separate test DB —
// this is a prototype, matching the existing Vitest integration tests'
// approach of running against the one local dev database).
export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:3000",
    trace: "on-first-retry",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
