/**
 * Standalone job worker for deployments (Vercel functions should not run long AI jobs).
 * Requires DATABASE_URL (PostgreSQL). With embedded PGlite, jobs run inside the Next.js process instead.
 */
import "./env";
import { tick } from "../src/server/jobs";
import { closeDb, dbKind } from "../src/db";

async function main() {
  if (dbKind() === "pglite") {
    console.error("The standalone worker needs DATABASE_URL (PostgreSQL). With embedded PGlite, jobs run in the Next.js server (JOB_RUNNER=inprocess).");
    process.exit(1);
  }
  console.log("P-Entity job worker started. Polling for queued jobs...");
  let stop = false;
  const shutdown = async () => {
    stop = true;
    await closeDb();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  while (!stop) {
    const worked = await tick();
    if (!worked) await new Promise((r) => setTimeout(r, 3000));
  }
}
main();
