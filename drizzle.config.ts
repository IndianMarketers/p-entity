import { defineConfig } from "drizzle-kit";

// Migrations are generated from src/db/schema.ts and applied by scripts/migrate.ts
// against either embedded PGlite (local default) or any PostgreSQL / Supabase DATABASE_URL.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});
