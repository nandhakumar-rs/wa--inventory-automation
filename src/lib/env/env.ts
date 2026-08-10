import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  OPENAI_API_KEY: z.string().min(1, "OPENAI_API_KEY is required"),
  // No hardcoded default — PRD requires the model to be a deliberate,
  // explicit choice via environment configuration, not a silent fallback.
  OPENAI_MODEL: z.string().min(1, "OPENAI_MODEL is required"),
});

// Parsed once at import time so misconfiguration fails fast at startup
// instead of surfacing as an obscure error deep inside a request.
export const env = envSchema.parse(process.env);
