import "./env";
import { getDb, closeDb, dbKind } from "../src/db";
import { runMigrations } from "../src/db/migrate";

async function main() {
  const db = await getDb();
  await runMigrations(db);
  console.log(`Migrations applied (${dbKind()}).`);
  await closeDb();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
