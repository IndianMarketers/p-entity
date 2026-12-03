import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import * as s from "@/db/schema";
import { audit, loadClient, loadProject, requireWrite, type Ctx } from "../access";
import { badRequest, notFound } from "../errors";
import { safeFetchText, htmlToText } from "@/lib/security/safe-fetch";

export const clientInput = z.object({
  name: z.string().trim().min(1, "Client name is required"),
  websiteUrl: z.string().trim().url("Website URL must be a valid URL").or(z.literal("")),
  industryId: z.string().optional().nullable(),
  industryLabel: z.string().trim().default(""),
  primaryOfferings: z.string().trim().min(1, "Primary products or services are required"),
  businessObjective: z.string().trim().min(1, "Business objective is required"),
  targetAudience: z.string().trim().min(1, "Target audience is required (use 'Not yet defined' if unknown)"),
  subIndustry: z.string().default(""),
  businessDescription: z.string().default(""),
  geographicMarket: z.string().default(""),
  primaryLanguage: z.string().default("English"),
  country: z.string().default(""),
  targetPageTypes: z.string().default(""),
  businessPriorities: z.string().default(""),
  excludedOfferings: z.string().default(""),
  contentRestrictions: z.string().default(""),
  competitorInfo: z.string().default(""),
  additionalInstructions: z.string().default(""),
});
export type ClientInput = z.infer<typeof clientInput>;

export async function listClients(ctx: Ctx) {
  const rows = await ctx.db
    .select({ c: s.clients, industry: s.industries.name })
    .from(s.clients)
    .leftJoin(s.industries, eq(s.industries.id, s.clients.industryId))
    .where(eq(s.clients.workspaceId, ctx.workspaceId))
    .orderBy(s.clients.name);
  let visible = rows;
  if (ctx.role === "restricted") {
    const acc = await ctx.db.select().from(s.clientAccess).where(eq(s.clientAccess.userId, ctx.userId));
    const ids = new Set(acc.map((a) => a.clientId));
    visible = rows.filter((r) => ids.has(r.c.id));
  }
  const ids = visible.map((r) => r.c.id);
  const projs = ids.length ? await ctx.db.select().from(s.projects).where(inArray(s.projects.clientId, ids)).orderBy(s.projects.name) : [];
  return visible.map((r) => ({ ...r.c, industryName: r.industry ?? r.c.industryLabel, projects: projs.filter((p) => p.clientId === r.c.id) }));
}

export async function createClient(ctx: Ctx, input: ClientInput) {
  requireWrite(ctx);
  const v = clientInput.parse(input);
  if (v.industryId) {
    const [ind] = await ctx.db.select().from(s.industries).where(eq(s.industries.id, v.industryId)).limit(1);
    if (!ind || ind.workspaceId !== ctx.workspaceId) throw badRequest("Unknown industry.");
    if (!v.industryLabel) v.industryLabel = ind.name;
  }
  if (!v.industryId && !v.industryLabel) throw badRequest("Industry is required.");
  const [c] = await ctx.db
    .insert(s.clients)
    .values({ ...v, industryId: v.industryId || null, workspaceId: ctx.workspaceId, createdBy: ctx.userId })
    .returning();
  await audit(ctx, "client.create", "client", c.id, { name: c.name }, { clientId: c.id });
  return c.id;
}

export async function updateClient(ctx: Ctx, clientId: string, input: Partial<ClientInput>) {
  await loadClient(ctx, clientId, true);
  const v = clientInput.partial().parse(input);
  await ctx.db.update(s.clients).set({ ...v, industryId: v.industryId === undefined ? undefined : v.industryId || null, updatedAt: new Date() }).where(eq(s.clients.id, clientId));
  await audit(ctx, "client.update", "client", clientId, v, { clientId });
}

export async function addClientDocument(ctx: Ctx, clientId: string, doc: { filename: string; text: string; kind?: string; sourceUrl?: string }) {
  await loadClient(ctx, clientId, true);
  const text = doc.text.slice(0, 200000);
  if (!text.trim()) throw badRequest("The document has no text content.");
  const [d] = await ctx.db
    .insert(s.clientDocuments)
    .values({ clientId, filename: doc.filename, textContent: text, kind: doc.kind ?? "upload", sourceUrl: doc.sourceUrl })
    .returning();
  await audit(ctx, "client.document_added", "client_document", d.id, { filename: doc.filename, kind: d.kind }, { clientId });
  return d.id;
}

export async function deleteClientDocument(ctx: Ctx, clientId: string, docId: string) {
  await loadClient(ctx, clientId, true);
  await ctx.db.delete(s.clientDocuments).where(and(eq(s.clientDocuments.id, docId), eq(s.clientDocuments.clientId, clientId)));
}

/** Extract text from a user-approved public URL (SSRF-protected). Failures are returned so the user can paste content manually. */
export async function extractWebsite(ctx: Ctx, clientId: string, url: string) {
  await loadClient(ctx, clientId, true);
  const res = await safeFetchText(url);
  const { title, text } = res.contentType.includes("html") ? htmlToText(res.body) : { title: url, text: res.body.slice(0, 60000) };
  if (text.length < 50) throw badRequest("Very little readable text was found on that page (it may be rendered with JavaScript). Paste the content manually instead.");
  const id = await addClientDocument(ctx, clientId, { filename: title || res.finalUrl, text, kind: "website_extract", sourceUrl: res.finalUrl });
  return { id, title, chars: text.length, finalUrl: res.finalUrl };
}

/* --------------------------- Business Context Profile --------------------------- */

export const PROFILE_FIELDS = [
  ["industry", "Industry"],
  ["sub_industry", "Sub-industry"],
  ["business_model", "Business model"],
  ["primary_offerings", "Primary commercial offerings"],
  ["secondary_offerings", "Secondary offerings"],
  ["customer_types", "Customer types"],
  ["customer_problems", "Customer problems"],
  ["purchase_journey", "Purchase or evaluation journey"],
  ["business_goals", "Business goals"],
  ["decision_scope", "Relevant decision-making scope"],
  ["excluded_subject_areas", "Excluded subject areas"],
  ["target_page_types", "Target page types"],
  ["content_opportunities", "Content opportunities (general)"],
] as const;

export async function profiles(ctx: Ctx, clientId: string) {
  await loadClient(ctx, clientId);
  return ctx.db.select().from(s.businessProfiles).where(eq(s.businessProfiles.clientId, clientId)).orderBy(desc(s.businessProfiles.version));
}

export async function saveProfileDraft(ctx: Ctx, clientId: string, data: Record<string, unknown>, source = "manual") {
  await loadClient(ctx, clientId, true);
  const all = await ctx.db.select().from(s.businessProfiles).where(eq(s.businessProfiles.clientId, clientId));
  const draft = all.find((p) => p.status === "draft");
  if (draft) {
    await ctx.db.update(s.businessProfiles).set({ data, source: source === "manual" && draft.source !== "manual" ? `${draft.source}+edited` : source }).where(eq(s.businessProfiles.id, draft.id));
    await audit(ctx, "profile.draft_saved", "business_profile", draft.id, {}, { clientId });
    return draft.id;
  }
  const version = all.reduce((m, p) => Math.max(m, p.version), 0) + 1;
  const [p] = await ctx.db.insert(s.businessProfiles).values({ clientId, version, status: "draft", source, data, createdBy: ctx.userId }).returning();
  await audit(ctx, "profile.draft_created", "business_profile", p.id, { version, source }, { clientId });
  return p.id;
}

export async function approveProfile(ctx: Ctx, clientId: string, profileId: string) {
  await loadClient(ctx, clientId, true);
  const [p] = await ctx.db.select().from(s.businessProfiles).where(and(eq(s.businessProfiles.id, profileId), eq(s.businessProfiles.clientId, clientId))).limit(1);
  if (!p) throw notFound("Profile");
  if (p.status !== "draft") throw badRequest("Only a draft profile can be approved.");
  await ctx.db.update(s.businessProfiles).set({ status: "superseded" }).where(and(eq(s.businessProfiles.clientId, clientId), eq(s.businessProfiles.status, "approved")));
  await ctx.db.update(s.businessProfiles).set({ status: "approved", approvedAt: new Date(), approvedBy: ctx.userId }).where(eq(s.businessProfiles.id, profileId));
  await audit(ctx, "profile.approved", "business_profile", profileId, { version: p.version }, { clientId });
}

export async function approvedProfile(ctx: Ctx, clientId: string) {
  const [p] = await ctx.db
    .select()
    .from(s.businessProfiles)
    .where(and(eq(s.businessProfiles.clientId, clientId), eq(s.businessProfiles.status, "approved")))
    .limit(1);
  return p ?? null;
}

/* --------------------------------- Projects --------------------------------- */

export const projectInput = z.object({
  name: z.string().trim().min(1, "Project name is required"),
  projectType: z.enum([
    "geography",
    "locality",
    "outlet",
    "product_category",
    "service_category",
    "audience_segment",
    "investment_objective",
    "business_vertical",
    "landing_page",
    "custom",
  ]),
  description: z.string().default(""),
  country: z.string().default(""),
  state: z.string().default(""),
  city: z.string().default(""),
  locality: z.string().default(""),
  productCategory: z.string().default(""),
  serviceCategory: z.string().default(""),
  audienceType: z.string().default(""),
  useCase: z.string().default(""),
  targetUrl: z.string().trim().url("Target URL must be valid").or(z.literal("")).default(""),
  businessPriorities: z.string().default(""),
  existingResearch: z.string().default(""),
});
export type ProjectInput = z.infer<typeof projectInput>;
const GEO_TYPES = new Set(["geography", "locality", "outlet"]);

export async function createProject(ctx: Ctx, clientId: string, input: ProjectInput) {
  await loadClient(ctx, clientId, true);
  const v = projectInput.parse(input);
  const [p] = await ctx.db
    .insert(s.projects)
    .values({ ...v, clientId, isGeographic: GEO_TYPES.has(v.projectType), createdBy: ctx.userId })
    .returning();
  if (v.targetUrl) await ctx.db.insert(s.targetPages).values({ projectId: p.id, url: v.targetUrl, label: `${v.name} page`, isPrimary: true, pageType: GEO_TYPES.has(v.projectType) ? "city_page" : "category_page" });
  await audit(ctx, "project.create", "project", p.id, { name: p.name }, { clientId, projectId: p.id });
  return p.id;
}

export async function updateProject(ctx: Ctx, projectId: string, input: Partial<ProjectInput>) {
  const { project } = await loadProject(ctx, projectId, true);
  const v = projectInput.partial().parse(input);
  await ctx.db
    .update(s.projects)
    .set({ ...v, isGeographic: v.projectType ? GEO_TYPES.has(v.projectType) : undefined, updatedAt: new Date() })
    .where(eq(s.projects.id, projectId));
  if (v.targetUrl) {
    await ctx.db.insert(s.targetPages).values({ projectId, url: v.targetUrl, label: `${v.name ?? project.name} page`, isPrimary: true }).onConflictDoNothing();
  }
  await audit(ctx, "project.update", "project", projectId, v, { clientId: project.clientId, projectId });
}

export async function setStageFlag(ctx: Ctx, projectId: string, stage: string, flag: { skipped?: boolean; outdated?: boolean; note?: string }) {
  const { project } = await loadProject(ctx, projectId, true);
  const flags = { ...(project.stageFlags ?? {}) };
  flags[stage] = { ...(flags[stage] ?? {}), ...flag };
  await ctx.db.update(s.projects).set({ stageFlags: flags }).where(eq(s.projects.id, projectId));
  await audit(ctx, "project.stage_flag", "project", projectId, { stage, ...flag }, { clientId: project.clientId, projectId });
}

export async function addTargetPage(ctx: Ctx, projectId: string, page: { url: string; label?: string; pageType?: string; isPrimary?: boolean }) {
  await loadProject(ctx, projectId, true);
  const url = z.string().url().parse(page.url.trim());
  await ctx.db
    .insert(s.targetPages)
    .values({ projectId, url, label: page.label ?? "", pageType: page.pageType ?? "other", isPrimary: !!page.isPrimary })
    .onConflictDoUpdate({ target: [s.targetPages.projectId, s.targetPages.url], set: { label: page.label ?? "", pageType: page.pageType ?? "other" } });
}

export async function removeTargetPage(ctx: Ctx, projectId: string, pageId: string) {
  await loadProject(ctx, projectId, true);
  await ctx.db.delete(s.targetPages).where(and(eq(s.targetPages.id, pageId), eq(s.targetPages.projectId, projectId)));
}
