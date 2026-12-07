/**
 * Loads the worked example (HOABL plots in Nagpur, all 10 steps done and reviewed) into the current database.
 * Safe to re-run: it does nothing when the example is already there. Runs on every Vercel deploy.
 *
 *   npm run db:example
 */
import "./env";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb, closeDb } from "../src/db";
import * as s from "../src/db/schema";
import { seedBase } from "./seed";
import { loadSnapshot } from "./example/snapshot";

export const EXAMPLE_FILE = path.join(process.cwd(), "scripts", "example", "hoabl-nagpur.json");

export async function seedExample() {
  if (!fs.existsSync(EXAMPLE_FILE)) {
    console.warn("[example] scripts/example/hoabl-nagpur.json not found - skipping.");
    return;
  }
  const db = await getDb();
  const ws = await seedBase();
  let [m] = await db.select().from(s.workspaceMembers).where(eq(s.workspaceMembers.workspaceId, ws.id)).limit(1);
  if (!m) {
    // same owner the app creates when it opens on an empty database
    const email = (process.env.SEED_ADMIN_EMAIL || "owner@workspace.local").trim().toLowerCase();
    let [u] = await db.select().from(s.users).where(eq(s.users.email, email)).limit(1);
    if (!u) [u] = await db.insert(s.users).values({ email, name: "Admin", passwordHash: null }).returning();
    [m] = await db.insert(s.workspaceMembers).values({ workspaceId: ws.id, userId: u.id, role: "owner" }).returning();
  }
  const loaded = await loadSnapshot(db, EXAMPLE_FILE, { workspaceId: ws.id, ownerId: m.userId });
  console.log(loaded ? "[example] HOABL (Example) loaded." : "[example] already loaded - nothing to do.");
}

if (process.argv[1] && path.resolve(process.argv[1]).endsWith("seed-example.ts"))
  seedExample()
    .then(() => closeDb())
    .catch(async (e) => {
      console.error("[example]", e instanceof Error ? e.message : e);
      await closeDb().catch(() => {});
      process.exit(1);
    });
