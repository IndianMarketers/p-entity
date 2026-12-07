/**
 * Writes the finished example from the scratch database to scripts/example/hoabl-nagpur.json.
 *   PGLITE_DIR=./data/example-build npx tsx scripts/example/export.mts
 */
import "../env";
import { eq } from "drizzle-orm";
import { getDb, closeDb } from "../../src/db";
import * as s from "../../src/db/schema";
import { exportSnapshot } from "./snapshot";
import { EXAMPLE_CLIENT } from "./inputs";

if (!process.env.PGLITE_DIR?.includes("example")) throw new Error("Run with PGLITE_DIR=./data/example-build");
const db = await getDb();
const [client] = await db.select().from(s.clients).where(eq(s.clients.name, EXAMPLE_CLIENT.name));
if (!client) throw new Error("Example client not found - run generate.mts first.");
const counts = await exportSnapshot(db, client.id, "scripts/example/hoabl-nagpur.json");
console.table(counts);
await closeDb();
