import { DrizzleQueryError } from "drizzle-orm";
import postgres from "postgres";

// A query run inside db.transaction() (e.g. an insert that hits a unique
// constraint under a concurrent race) surfaces as a DrizzleQueryError
// wrapping the real postgres.PostgresError in `.cause`, not as a
// postgres.PostgresError directly — `error instanceof postgres.PostgresError`
// alone misses this and always false-negatives inside a transaction,
// letting the real race-recovery branch in createOrder/createInvoice/
// createCustomer never run and the raw error escape uncaught instead.
// Discovered as an intermittent (~1-in-3) test flake during V4 Step 5;
// fixed by unwrapping `.cause` before checking, here, once, rather than
// duplicating the unwrap in every caller.
export function isUniqueConstraintViolation(
  error: unknown,
  constraintName: string,
): boolean {
  const cause = error instanceof DrizzleQueryError ? error.cause : error;
  return (
    cause instanceof postgres.PostgresError &&
    cause.code === "23505" &&
    cause.constraint_name === constraintName
  );
}
