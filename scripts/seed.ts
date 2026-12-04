/**
 * Base seed: workspace, first admin user (local auth) and three industry configurations
 * (journey taxonomies and content genres are configurable data, editable in the app).
 */
import "./env";
import { eq } from "drizzle-orm";
import { getDb, closeDb } from "../src/db";
import { runMigrations } from "../src/db/migrate";
import * as s from "../src/db/schema";
import { hashPassword } from "../src/lib/auth/password";

export const INDUSTRY_SEED = [
  {
    name: "Real Estate",
    description: "Residential land, plots, apartments and property investment.",
    journeyStages: ["Awareness", "Research", "Evaluation", "Due Diligence", "Purchase", "Post-Purchase"],
    contentGenres: ["Legal", "Documentation", "Pricing", "Investment", "Infrastructure", "Location", "Buying Process", "Plot Selection", "Buildability", "Market Research", "Environment", "Comparison"],
  },
  {
    name: "Restaurant and Dining",
    description: "Restaurants, buffets, casual and group dining.",
    journeyStages: ["Inspiration", "Discovery", "Comparison", "Reservation", "Visit", "Post-Visit"],
    contentGenres: ["Dining Format", "Menu & Food", "Occasions", "Location", "Reservations", "Dietary", "Value", "Experience"],
  },
  {
    name: "Financial Services",
    description: "Mutual funds, SIPs, ETFs and investment products (education only, no personalised advice).",
    journeyStages: ["Awareness", "Learning", "Evaluation", "Decision", "Investing", "Monitoring"],
    contentGenres: ["Basics", "Product Explainer", "Risk", "Taxation", "Comparison", "Process", "Regulation", "Calculators"],
  },
];

export async function seedBase() {
  const db = await getDb();
  await runMigrations(db);
  const wsName = process.env.SEED_WORKSPACE_NAME || "Indian Marketers";
  let [ws] = await db.select().from(s.workspaces).limit(1);
  if (!ws) [ws] = await db.insert(s.workspaces).values({ name: wsName }).returning();
  const email = (process.env.SEED_ADMIN_EMAIL || "").trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD || "";
  if (email) {
    let [u] = await db.select().from(s.users).where(eq(s.users.email, email)).limit(1);
    if (!u) {
      if (process.env.REQUIRE_LOGIN === "true" && (process.env.AUTH_MODE ?? "local") === "local" && (password.length < 10 || password === "change-me-before-use"))
        throw new Error("Set SEED_ADMIN_PASSWORD (min 10 chars, not the placeholder) in .env.local before seeding.");
      [u] = await db.insert(s.users).values({ email, name: "Admin", passwordHash: password ? await hashPassword(password) : null }).returning();
      console.log(`Created admin user ${email}`);
    }
    await db.insert(s.workspaceMembers).values({ workspaceId: ws.id, userId: u.id, role: "owner" }).onConflictDoNothing();
  } else console.log("SEED_ADMIN_EMAIL not set - skipped admin user.");
  for (const ind of INDUSTRY_SEED) await db.insert(s.industries).values({ ...ind, workspaceId: ws.id }).onConflictDoNothing();
  console.log(`Workspace "${ws.name}" ready.`);
  return ws;
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/seed.ts")) {
  seedBase()
    .then(() => closeDb())
    .catch((e) => {
      console.error(e.message ?? e);
      process.exit(1);
    });
}
