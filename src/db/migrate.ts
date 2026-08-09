import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import { env } from "@/lib/env/env";

async function main() {
  const migrationClient = postgres(env.DATABASE_URL, { max: 1 });
  const db = drizzle(migrationClient);

  await migrate(db, { migrationsFolder: "./drizzle" });
  await migrationClient.end();
}

main()
  .then(() => {
    console.log("Migrations applied successfully.");
  })
  .catch((error: unknown) => {
    console.error("Migration failed:", error);
    process.exitCode = 1;
  });
