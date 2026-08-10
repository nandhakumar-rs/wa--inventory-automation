import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettierConfig from "eslint-config-prettier";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettierConfig,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "drizzle/**",
  ]),
  // V4 added a `context: ToolContext` second parameter to every tool's
  // execute() (see src/agent/tools/types.ts) so the two tools that need it
  // (confirm/cancel_pending_action) and the three that persist a pending
  // action can access the current conversation id. Most tools still don't
  // need it — `_context` is the standard, explicit way to mark that as
  // intentional rather than accumulate an unused-vars warning per tool.
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_" },
      ],
    },
  },
]);

export default eslintConfig;
