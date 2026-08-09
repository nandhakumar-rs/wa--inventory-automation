import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
});

// Parsed once at import time so misconfiguration fails fast at startup
// instead of surfacing as an obscure error deep inside a request.
export const env = envSchema.parse(process.env);
