// Vitest, like tsx, does not auto-load .env files; mirror the --env-file
// approach used by the db:migrate/db:seed scripts via Node's built-in loader.
process.loadEnvFile();
