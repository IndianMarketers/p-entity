/**
 * DEMONSTRATION DATASET (clearly labelled). This is NOT the approved HOABL framework and contains
 * no AI output, no SEO metrics and no fabricated facts: only example entities, prompts and project inputs
 * from the build specification, so the workflow can be exercised end to end.
 */
import "./env";
import { eq, and } from "drizzle-orm";
import { getDb, closeDb } from "../src/db";
import * as s from "../src/db/schema";
import { seedBase } from "./seed";
import type { Ctx } from "../src/server/access";
import * as libs from "../src/server/services/libraries";
import * as clients from "../src/server/services/clients";
import * as ents from "../src/server/services/entities";
import * as pr from "../src/server/services/prompts";
import * as wt from "../src/server/services/weighting";

export const DEMO = {
  realEstate: {
    families: {
      "Core Real Estate": ["Land", "Plot", "Real Estate Project"],
      "Property Documentation": ["Property Title", "Ownership", "Land Record", "Encumbrance"],
      "Legal and Regulatory": ["RERA", "Layout Approval", "Due Diligence"],
      "Physical Land and Buildability": ["Road Width", "FSI", "Setbacks", "Buildability"],
      "Geography and Location": ["Locality"],
      "Pricing and Investment": ["Property Pricing", "Investment"],
      "Infrastructure and Connectivity": ["Airport", "Growth Corridor"],
      "Economy and Employment": ["Employment Hub"],
    } as Record<string, string[]>,
    prompts: [
      ["land nagpur", "What should I check before buying land in Nagpur?", "Nagpur"],
      ["land vs gold", "Is land better than gold?", ""],
      ["plot price nagpur", "What is the price of a 1,000 sq. ft. plot in Nagpur?", "Nagpur"],
      ["land investment nagpur", "Which areas in Nagpur are suitable for land investment?", "Nagpur"],
      ["road width construction", "How does road width affect plot construction?", ""],
      ["", "Give me more details about it.", ""],
      ["codename nagpur marina", "Codename Nagpur Marina project price.", "Nagpur"],
    ],
  },
  restaurant: {
    families: {
      "Dining Format": ["Buffet", "Unlimited Food", "Food Variety"],
      "Occasions and Groups": ["Group Dining", "Family Dining", "Dining Occasion"],
      "Visit Planning": ["Reservation", "Seating", "Location", "Lunch", "Dinner"],
      "Dietary": ["Dietary Suitability"],
    } as Record<string, string[]>,
  },
  finance: {
    families: {
      "Products": ["Mutual Fund", "SIP"],
      "Risk and Suitability": ["Risk", "Investment Horizon", "Investor Objective", "Liquidity"],
      "Tax and Regulation": ["Taxation"],
    } as Record<string, string[]>,
  },
};

async function library(ctx: Ctx, industryName: string, name: string, families: Record<string, string[]>) {
  const [ind] = await ctx.db.select().from(s.industries).where(and(eq(s.industries.workspaceId, ctx.workspaceId), eq(s.industries.name, industryName)));
  const existing = await ctx.db.select().from(s.entityLibraries).where(eq(s.entityLibraries.name, name));
  if (existing[0]) {
    const [v] = await ctx.db.select().from(s.entityLibraryVersions).where(eq(s.entityLibraryVersions.libraryId, existing[0].id));
    return { industryId: ind.id, versionId: v.id };
  }
  const { versionId } = await libs.createLibrary(ctx, { industryId: ind.id, name, description: "DEMO library - illustrative example entities only, not an approved client framework." });
  const items = Object.entries(families).flatMap(([family, names]) => names.map((n) => ({ name: n, family, source: "demo" })));
  await libs.addMasterEntities(ctx, versionId, items);
  await libs.publishVersion(ctx, versionId);
  return { industryId: ind.id, versionId };
}

export async function seedDemo() {
  const ws = await seedBase();
  const db = await getDb();
  const [owner] = await db.select().from(s.workspaceMembers).where(eq(s.workspaceMembers.workspaceId, ws.id));
  if (!owner) throw new Error("No workspace member exists; set SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD and run db:seed first.");
  const ctx: Ctx = { db, userId: owner.userId, workspaceId: ws.id, role: "owner" };
  const already = await db.select().from(s.clients).where(and(eq(s.clients.workspaceId, ws.id), eq(s.clients.isDemo, true)));
  if (already.length) {
    console.log("Demo data already present.");
    return;
  }

  // HOABL (Real Estate)
  const re = await library(ctx, "Real Estate", "Real Estate Framework (DEMO)", DEMO.realEstate.families);
  const hoabl = await clients.createClient(ctx, {
    name: "HOABL (Demo)",
    websiteUrl: "https://www.hoabl.com",
    industryId: re.industryId,
    industryLabel: "Real Estate",
    primaryOfferings: "Residential land and plotted development",
    businessObjective: "Build topical authority for land / plot buying research (demo)",
    targetAudience: "Not yet defined",
    subIndustry: "Plotted development",
    businessDescription: "",
    geographicMarket: "India",
    primaryLanguage: "English",
    country: "India",
    targetPageTypes: "City pages, project pages",
    businessPriorities: "",
    excludedOfferings: "",
    contentRestrictions: "",
    competitorInfo: "",
    additionalInstructions: "Demonstration client created by the seed script.",
  });
  await db.update(s.clients).set({ isDemo: true }).where(eq(s.clients.id, hoabl));
  await ents.deriveFromMaster(ctx, hoabl, re.versionId);
  const nagpur = await clients.createProject(ctx, hoabl, {
    name: "Nagpur",
    projectType: "geography",
    description: "Demo geographical project",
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
  await pr.importPrompts(
    ctx,
    nagpur,
    DEMO.realEstate.prompts.map(([keyword, prompt, location], i) => ({ rowNumber: i + 2, data: { keyword, prompt, location } })),
    { filename: "demo-prompts", sheet: "", mapping: {} },
  );
  await pr.upsertDisambiguation(ctx, hoabl, { term: "Marina", treatment: "project_name", note: "Part of a project name (Codename Nagpur Marina); excluded from the entity list per the source methodology." });
  await wt.loadTemplate(ctx, hoabl, "real_estate_hoabl_v1");

  // Barbeque Nation (Restaurant)
  const rs = await library(ctx, "Restaurant and Dining", "Restaurant and Dining Framework (DEMO)", DEMO.restaurant.families);
  const bbq = await clients.createClient(ctx, {
    name: "Barbeque Nation (Demo)",
    websiteUrl: "https://www.barbequenation.com",
    industryId: rs.industryId,
    industryLabel: "Restaurant and Dining",
    primaryOfferings: "Buffet and restaurant dining",
    businessObjective: "Support outlet pages with dining research content (demo)",
    targetAudience: "Not yet defined",
    subIndustry: "",
    businessDescription: "",
    geographicMarket: "India",
    primaryLanguage: "English",
    country: "India",
    targetPageTypes: "Outlet pages",
    businessPriorities: "",
    excludedOfferings: "",
    contentRestrictions: "",
    competitorInfo: "",
    additionalInstructions: "Demonstration client created by the seed script.",
  });
  await db.update(s.clients).set({ isDemo: true }).where(eq(s.clients.id, bbq));
  await ents.deriveFromMaster(ctx, bbq, rs.versionId);
  await clients.createProject(ctx, bbq, {
    name: "Connaught Place",
    projectType: "outlet",
    description: "Demo outlet project",
    country: "India",
    state: "Delhi",
    city: "New Delhi",
    locality: "Connaught Place",
    productCategory: "",
    serviceCategory: "",
    audienceType: "",
    useCase: "",
    targetUrl: "https://www.barbequenation.com/restaurants/newdelhi/connaughtplace",
    businessPriorities: "",
    existingResearch: "",
  });
  await wt.loadTemplate(ctx, bbq, "restaurant_illustrative_v1");

  // Financial services (non-geographic)
  const fs = await library(ctx, "Financial Services", "Financial Services Framework (DEMO)", DEMO.finance.families);
  const fin = await clients.createClient(ctx, {
    name: "Financial Services Demo AMC",
    websiteUrl: "",
    industryId: fs.industryId,
    industryLabel: "Financial Services",
    primaryOfferings: "Mutual funds and SIPs",
    businessObjective: "Investor education content planning (demo, no personalised advice)",
    targetAudience: "Not yet defined",
    subIndustry: "Asset management",
    businessDescription: "",
    geographicMarket: "India",
    primaryLanguage: "English",
    country: "India",
    targetPageTypes: "Category pages, product pages",
    businessPriorities: "",
    excludedOfferings: "",
    contentRestrictions: "No personalised investment recommendations. No guaranteed-return claims.",
    competitorInfo: "",
    additionalInstructions: "Demonstration client created by the seed script.",
  });
  await db.update(s.clients).set({ isDemo: true }).where(eq(s.clients.id, fin));
  await ents.deriveFromMaster(ctx, fin, fs.versionId);
  await clients.createProject(ctx, fin, {
    name: "SIP",
    projectType: "product_category",
    description: "Demo non-geographical project",
    country: "India",
    state: "",
    city: "",
    locality: "",
    productCategory: "Systematic Investment Plans",
    serviceCategory: "",
    audienceType: "First-time investors",
    useCase: "Long-term wealth creation education",
    targetUrl: "",
    businessPriorities: "",
    existingResearch: "",
  });
  console.log("Demo data created: HOABL (Demo) / Nagpur, Barbeque Nation (Demo) / Connaught Place, Financial Services Demo AMC / SIP.");
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/seed-demo.ts")) {
  seedDemo()
    .then(() => closeDb())
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
