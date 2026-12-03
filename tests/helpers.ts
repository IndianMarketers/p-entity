import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/db/schema";
import { setDbForTesting, type DB } from "@/db";
import { runMigrations } from "@/db/migrate";
import type { Ctx } from "@/server/access";
import * as libs from "@/server/services/libraries";
import * as clients from "@/server/services/clients";
import * as ents from "@/server/services/entities";
import * as wt from "@/server/services/weighting";

export async function testDb(): Promise<DB> {
  const client = new PGlite();
  await client.waitReady;
  const db = drizzle(client, { schema }) as unknown as DB;
  await runMigrations(db, "pglite");
  setDbForTesting(db);
  return db;
}

export async function makeWorkspace(db: DB, name = "WS", role: Ctx["role"] = "owner"): Promise<Ctx> {
  const [ws] = await db.insert(schema.workspaces).values({ name }).returning();
  const [u] = await db.insert(schema.users).values({ email: `${name.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.test`, name }).returning();
  await db.insert(schema.workspaceMembers).values({ workspaceId: ws.id, userId: u.id, role });
  return { db, userId: u.id, workspaceId: ws.id, role };
}

export const RE_FAMILIES: Record<string, string[]> = {
  "Core Real Estate": ["Land", "Plot", "Real Estate Project", "Property Investment"],
  "Property Documentation": ["Property Title", "Ownership", "Land Record", "Encumbrance"],
  "Legal and Regulatory": ["RERA", "Layout Approval", "Due Diligence"],
  "Physical Land and Buildability": ["Road Width", "FSI", "Setbacks", "Buildability"],
  "Pricing and Investment": ["Property Market Pricing"],
  "Infrastructure and Connectivity": ["Airport", "Growth Corridor"],
  "Economy and Employment": ["Employment Hub"],
};

/** Real-estate client with approved entity set and approved HOABL reference framework. */
export async function realEstateSetup(ctx: Ctx, opts: { approve?: boolean } = { approve: true }) {
  const ind = await libs.upsertIndustry(ctx, { name: `Real Estate ${Math.random().toString(36).slice(2, 6)}`, journeyStages: ["Awareness", "Research", "Evaluation", "Due Diligence", "Purchase", "Post-Purchase"], contentGenres: ["Legal", "Pricing", "Buildability"] });
  const { versionId } = await libs.createLibrary(ctx, { industryId: ind, name: "RE Lib" });
  await libs.addMasterEntities(ctx, versionId, Object.entries(RE_FAMILIES).flatMap(([family, names]) => names.map((name) => ({ name, family, attributes: name === "Plot" ? ["Size", "Price", "Frontage"] : [] }))));
  await libs.publishVersion(ctx, versionId);
  const clientId = await clients.createClient(ctx, {
    name: "HOABL Test",
    websiteUrl: "https://www.hoabl.com",
    industryId: ind,
    industryLabel: "",
    primaryOfferings: "Residential plots",
    businessObjective: "Topical authority",
    targetAudience: "Not yet defined",
    subIndustry: "",
    businessDescription: "",
    geographicMarket: "",
    primaryLanguage: "English",
    country: "India",
    targetPageTypes: "",
    businessPriorities: "",
    excludedOfferings: "",
    contentRestrictions: "",
    competitorInfo: "",
    additionalInstructions: "",
  });
  await ents.deriveFromMaster(ctx, clientId, versionId);
  const all = await ents.listClientEntities(ctx, clientId);
  if (opts.approve) {
    await ents.setEntityStatus(ctx, clientId, all.map((e) => e.id), "approve");
    await ents.approveEntitySet(ctx, clientId);
  }
  const fwVersion = await wt.loadTemplate(ctx, clientId, "real_estate_hoabl_v1");
  if (opts.approve) await wt.approveVersion(ctx, clientId, fwVersion);
  const projectId = await clients.createProject(ctx, clientId, {
    name: "Nagpur",
    projectType: "geography",
    description: "",
    country: "India",
    state: "Maharashtra",
    city: "Nagpur",
    locality: "",
    productCategory: "",
    serviceCategory: "",
    audienceType: "",
    useCase: "",
    targetUrl: "https://www.hoabl.com/property/nagpur",
    businessPriorities: "",
    existingResearch: "",
  });
  const byName = Object.fromEntries((await ents.listClientEntities(ctx, clientId)).map((e) => [e.name, e]));
  return { industryId: ind, versionId, clientId, projectId, fwVersion, byName };
}
