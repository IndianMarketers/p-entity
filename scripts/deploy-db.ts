/**
 * Runs during the Vercel build (`npm run vercel-build`), before `next build`:
 *  - applies database migrations to DATABASE_URL
 *  - creates the workspace, first admin user and industry presets if they are missing (safe to re-run)
 * Without DATABASE_URL it only prints a warning, so preview builds without a database still compile.
 */
import "./env";
import { closeDb } from "../src/db";
import { runMigrations } from "../src/db/migrate";
import { getDb } from "../src/db";
import { seedBase } from "./seed";

async function main() {
  if (!process.env.DATABASE_URL) {
    console.warn("[deploy-db] DATABASE_URL is not set - skipping migrations. The deployed app will not work until you add it.");
    return;
  }
  if (process.env.SEED_ADMIN_EMAIL) {
    await seedBase(); // also runs migrations
  } else {
    await runMigrations(await getDb());
    console.log("[deploy-db] Migrations applied. SEED_ADMIN_EMAIL not set, so no admin user was created.");
  }
}

main()
  .then(() => closeDb())
  .catch(async (e) => {
    console.error("[deploy-db]", e instanceof Error ? e.message : e);
    await closeDb().catch(() => {});
    process.exit(1);
  });
