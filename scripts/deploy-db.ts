/**
 * Runs during the Vercel build (`npm run vercel-build`), before `next build`:
 *  - applies database migrations to DATABASE_URL
 *  - creates the workspace, first admin user and industry presets if they are missing (safe to re-run)
 * Without DATABASE_URL it only prints a warning, so preview builds without a database still compile.
 */
import "./env";
import { closeDb } from "../src/db";
import { seedBase } from "./seed";
import { seedExample } from "./seed-example";

async function main() {
  if (!process.env.DATABASE_URL) {
    console.warn("[deploy-db] DATABASE_URL is not set - skipping migrations. The deployed app will not work until you add it.");
    return;
  }
  // Migrations + workspace + industry presets (+ the admin user when SEED_ADMIN_EMAIL is set). Safe to re-run.
  await seedBase();
  // The worked example (HOABL plots in Nagpur). Never blocks a deploy if it fails.
  if (process.env.SEED_EXAMPLE !== "false") await seedExample().catch((e) => console.warn("[deploy-db] example not loaded:", e instanceof Error ? e.message : e));
}

main()
  .then(() => closeDb())
  .catch(async (e) => {
    console.error("[deploy-db]", e instanceof Error ? e.message : e);
    await closeDb().catch(() => {});
    process.exit(1);
  });
