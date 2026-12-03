/** Usage: npm run user:create -- email@example.com "Full Name" role   (password is read from NEW_USER_PASSWORD env) */
import "./env";
import { eq } from "drizzle-orm";
import { getDb, closeDb } from "../src/db";
import * as s from "../src/db/schema";
import { hashPassword } from "../src/lib/auth/password";

async function main() {
  const [email, name = "", role = "editor"] = process.argv.slice(2);
  if (!email) throw new Error('Usage: npm run user:create -- email "Name" [owner|admin|editor|viewer|restricted]');
  const password = process.env.NEW_USER_PASSWORD ?? "";
  const db = await getDb();
  const [ws] = await db.select().from(s.workspaces).limit(1);
  if (!ws) throw new Error("Run npm run db:seed first.");
  let [u] = await db.select().from(s.users).where(eq(s.users.email, email.toLowerCase())).limit(1);
  if (!u) {
    if ((process.env.AUTH_MODE ?? "local") === "local" && password.length < 10) throw new Error("Set NEW_USER_PASSWORD (min 10 chars) for local auth.");
    [u] = await db.insert(s.users).values({ email: email.toLowerCase(), name, passwordHash: password ? await hashPassword(password) : null }).returning();
  }
  await db.insert(s.workspaceMembers).values({ workspaceId: ws.id, userId: u.id, role }).onConflictDoUpdate({ target: [s.workspaceMembers.workspaceId, s.workspaceMembers.userId], set: { role } });
  console.log(`User ${email} is ${role} in "${ws.name}".`);
  await closeDb();
}
main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
