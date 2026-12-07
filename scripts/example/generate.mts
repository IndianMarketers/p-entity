/**
 * Builds the worked example (HOABL plots in Nagpur) by running every step of the app with the real AI
 * provider, on a SEPARATE scratch database, then writes the result to scripts/example/hoabl-nagpur.json.
 * That file is reviewed by a person and is what `seed-example` loads (locally and on Vercel).
 *
 *   PGLITE_DIR=./data/example-build JOB_RUNNER=external npx tsx scripts/example/generate.mts [phase]
 *
 * Phases run in order and are skipped when already done, so the script can be re-run after a failure.
 */
import "../env";
import { and, eq, inArray, ne } from "drizzle-orm";
import { getDb, closeDb } from "../../src/db";
import * as s from "../../src/db/schema";
import { seedBase } from "../seed";
import type { Ctx } from "../../src/server/access";
import * as jobs from "../../src/server/jobs";
import * as libs from "../../src/server/services/libraries";
import * as clients from "../../src/server/services/clients";
import * as ents from "../../src/server/services/entities";
import * as wt from "../../src/server/services/weighting";
import * as pr from "../../src/server/services/prompts";
import * as cx from "../../src/server/services/context";
import * as rel from "../../src/server/services/relationships";
import * as tp from "../../src/server/services/topics";
import { currentFramework } from "../../src/server/services/common";
import { EXAMPLE_CLIENT, EXAMPLE_PROJECT, EXAMPLE_PROMPTS, EXAMPLE_SOURCES, EXAMPLE_LIBRARY, EXAMPLE_DICTIONARY } from "./inputs";
import { LIBRARY_ADDITIONS, ENTITY_EXCLUSIONS, ENTITY_EDITS, PROFILE_EDITS, FRAMEWORK_NOTES, CANDIDATE_DECISIONS, CONTEXT_REJECTIONS, APPLICABILITY_FIXES, CONTEXT_ADDITIONS, RELATIONSHIP_REJECTIONS, TOPIC_REJECTIONS, TOPIC_REWRITES, DUPLICATE_KEEP_APART, DUPLICATE_MERGE } from "./review";

if (!process.env.PGLITE_DIR?.includes("example")) throw new Error("Run with PGLITE_DIR=./data/example-build so your real data is not touched.");
process.env.JOB_RUNNER = "external";

const db = await getDb();
const ws = await seedBase();
let [m] = await db.select().from(s.workspaceMembers).where(eq(s.workspaceMembers.workspaceId, ws.id));
if (!m) {
  const [u] = await db.insert(s.users).values({ email: "owner@workspace.local", name: "Admin" }).returning();
  [m] = await db.insert(s.workspaceMembers).values({ workspaceId: ws.id, userId: u.id, role: "owner" }).returning();
}
const ctx: Ctx = { db, userId: m.userId, workspaceId: ws.id, role: "owner" };
await db.delete(s.rateLimits);

const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function run(operation: jobs.CreateJobInput["operation"], input: Omit<jobs.CreateJobInput, "operation">) {
  let r;
  try {
    r = await jobs.createJob(ctx, { mode: "full", confirmed: true, ...input, operation });
  } catch (e) {
    log(`  ${operation}: ${(e as Error).message}`);
    return;
  }
  if (r.needsConfirmation) throw new Error("unexpected confirmation");
  log(`  ${operation}: ${r.records} records in ${r.batches} AI calls`);
  while (await jobs.tick()) {
    /* run until the queue is empty */
  }
  const [j] = await db.select().from(s.aiGenerationJobs).where(eq(s.aiGenerationJobs.id, r.jobId));
  log(`  ${operation}: ${j.status} (${j.successfulRecords} ok, ${j.failedRecords} failed)`);
  for (const e of (j.errorLog ?? []).slice(-8)) log(`     ! ${(e as { message: string }).message}`);
}

const phase = process.argv[2] ?? "all";
const want = (p: string) => phase === "all" || phase === p;


const stop = async () => {
  await closeDb();
  process.exit(0);
};
// AI output sometimes uses non-breaking / typographic hyphens ("Macro‑Economic")
const norm = (x: string) => x.replace(/[‐-―−]/g, "-").trim().toLowerCase();
const same = (a: string, b: string) => norm(a) === norm(b);

/* 1. Industry library */
const [industry] = await db.select().from(s.industries).where(and(eq(s.industries.workspaceId, ws.id), eq(s.industries.name, "Real Estate")));
let [lib] = await db.select().from(s.entityLibraries).where(eq(s.entityLibraries.name, EXAMPLE_LIBRARY.name));
if (!lib) {
  await libs.createLibrary(ctx, { industryId: industry.id, name: EXAMPLE_LIBRARY.name, description: EXAMPLE_LIBRARY.description });
  [lib] = await db.select().from(s.entityLibraries).where(eq(s.entityLibraries.name, EXAMPLE_LIBRARY.name));
}
let [lv] = await db.select().from(s.entityLibraryVersions).where(eq(s.entityLibraryVersions.libraryId, lib.id));
if (lv.status === "draft") {
  log("1. Library");
  const fams = await db.select().from(s.entityFamilies).where(eq(s.entityFamilies.libraryVersionId, lv.id));
  if (!fams.length) await run("entity_families", { params: { libraryVersionId: lv.id, notes: EXAMPLE_LIBRARY.notes } });
  // reviewer adds the families the AI missed; the AI then fills them
  for (const f of EXAMPLE_LIBRARY.addFamilies) await libs.getOrCreateFamily(ctx, lv.id, f.name, f.description);
  await run("entity_library", { mode: "missing_only", params: { libraryVersionId: lv.id } });
  if (phase === "library") await stop();
  // reviewer adds core concepts the AI did not list, then publishes the library
  await libs.addMasterEntities(ctx, lv.id, LIBRARY_ADDITIONS.map((x) => ({ ...x, source: "manual" })));
  await libs.publishVersion(ctx, lv.id);
  [lv] = await db.select().from(s.entityLibraryVersions).where(eq(s.entityLibraryVersions.id, lv.id));
  log(`  library published with ${(await db.select().from(s.entities).where(eq(s.entities.libraryVersionId, lv.id))).length} entities`);
}

/* 2. Client + business profile */
let [client] = await db.select().from(s.clients).where(eq(s.clients.name, EXAMPLE_CLIENT.name));
if (!client) {
  log("2. Client");
  const id = await clients.createClient(ctx, { ...EXAMPLE_CLIENT, industryId: industry.id });
  await db.update(s.clients).set({ isDemo: true }).where(eq(s.clients.id, id));
  [client] = await db.select().from(s.clients).where(eq(s.clients.id, id));
  try {
    const r = await clients.extractWebsite(ctx, client.id, EXAMPLE_CLIENT.websiteUrl);
    log(`  website text: ${r.chars} chars (${r.title})`);
  } catch (e) {
    log(`  website: ${(e as Error).message}`);
  }
}
let profs = await db.select().from(s.businessProfiles).where(eq(s.businessProfiles.clientId, client.id));
if (!profs.some((p) => p.status === "approved")) {
  log("2. Business profile");
  if (!profs.length) await run("business_context", { clientId: client.id });
  if (phase === "profile") await stop();
  profs = await db.select().from(s.businessProfiles).where(eq(s.businessProfiles.clientId, client.id));
  const draft = profs.find((p) => p.status === "draft")!;
  const data = { ...(draft.data as Record<string, unknown>), ...PROFILE_EDITS };
  await clients.saveProfileDraft(ctx, client.id, data, "manual");
  await clients.approveProfile(ctx, client.id, draft.id);
}

/* 3. Entities: derive from the library, review, approve the set */
if (client.entitySetStatus !== "approved") {
  log("3. Entities");
  const existing = await db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, client.id));
  if (!existing.length) await ents.deriveFromMaster(ctx, client.id, lv.id);
  const list = (await db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, client.id))).sort((a, b) => a.code.localeCompare(b.code));
  const seen = new Map<string, string>();
  for (const e of list) {
    if (e.status !== "pending") continue;
    const reason = Object.entries(ENTITY_EXCLUSIONS).find(([n]) => same(n, e.name))?.[1];
    const dupOf = seen.get(e.name.trim().toLowerCase());
    if (reason || dupOf) {
      await ents.setEntityStatus(ctx, client.id, [e.id], "exclude", reason ?? `Same concept as ${dupOf}.`);
      continue;
    }
    seen.set(e.name.trim().toLowerCase(), `${e.code} ${e.name}`);
    const edit = Object.entries(ENTITY_EDITS).find(([n]) => same(n, e.name))?.[1];
    if (edit) await ents.editEntity(ctx, client.id, e.id, edit, "Definition made accurate during review.");
    await ents.setEntityStatus(ctx, client.id, [e.id], "approve", "Reviewed for the worked example.");
  }
  await ents.approveEntitySet(ctx, client.id);
  [client] = await db.select().from(s.clients).where(eq(s.clients.id, client.id));
  const after = await db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, client.id));
  log(`  ${after.filter((e) => e.status === "approved").length} approved, ${after.filter((e) => e.status === "excluded").length} excluded`);
}

// review decisions made after the set was approved (excluding keeps the set approved)
for (const e of await db.select().from(s.clientEntities).where(and(eq(s.clientEntities.clientId, client.id), eq(s.clientEntities.status, "approved")))) {
  const reason = Object.entries(ENTITY_EXCLUSIONS).find(([n]) => same(n, e.name))?.[1];
  if (reason) await ents.setEntityStatus(ctx, client.id, [e.id], "exclude", reason);
}

/* 4. Decision factors */
let fw = await currentFramework(db, client.id);
if (!fw.approved) {
  log("4. Decision factors");
  if (!fw.draft) await run("decision_variables", { clientId: client.id, params: { notes: FRAMEWORK_NOTES } });
  if (phase === "framework") await stop();
  fw = await currentFramework(db, client.id);
  const vars = await db.select().from(s.decisionVariables).where(eq(s.decisionVariables.frameworkVersionId, fw.draft!.id));
  if (Math.abs(vars.reduce((a, v) => a + Number(v.weight), 0) - 100) > 0.001) await wt.normaliseDraft(ctx, client.id, fw.draft!.id);
  await wt.approveVersion(ctx, client.id, fw.draft!.id);
  fw = await currentFramework(db, client.id);
}

/* 5. Score entities */
{
  const approvedIds = (await db.select().from(s.clientEntities).where(and(eq(s.clientEntities.clientId, client.id), eq(s.clientEntities.status, "approved")))).map((e) => e.id);
  const res = await db.select().from(s.entityWeightResults).where(eq(s.entityWeightResults.frameworkVersionId, fw.approved!.id));
  if (res.filter((r) => r.status === "approved").length < approvedIds.length) {
    log("5. Score entities");
    await run("variable_mapping", { clientId: client.id, mode: "missing_only" });
    if (phase === "weights") await stop();
    await wt.confirmMappings(ctx, client.id, fw.approved!.id, approvedIds);
    await wt.approveResults(ctx, client.id, fw.approved!.id, approvedIds);
  }
}

/* 6. Project + prompts */
let [project] = await db.select().from(s.projects).where(and(eq(s.projects.clientId, client.id), eq(s.projects.name, EXAMPLE_PROJECT.name)));
if (!project) {
  log("6. Project");
  const pid = await clients.createProject(ctx, client.id, EXAMPLE_PROJECT);
  [project] = await db.select().from(s.projects).where(eq(s.projects.id, pid));
  for (const d of EXAMPLE_DICTIONARY) await pr.upsertDisambiguation(ctx, client.id, d);
}
if (!(await db.select().from(s.prompts).where(eq(s.prompts.projectId, project.id))).length) {
  log("6. Prompts");
  const pid = project.id;
  await pr.importPrompts(
    ctx,
    pid,
    EXAMPLE_PROMPTS.map(([keyword, prompt, location], i) => ({ rowNumber: i + 2, data: { keyword, prompt, location } })),
    { filename: "nagpur-plot-questions.xlsx", sheet: "Questions", mapping: {} },
  );
}
if ((await db.select().from(s.prompts).where(and(eq(s.prompts.projectId, project.id), eq(s.prompts.mappingStatus, "unmapped")))).length) {
  await run("prompt_mapping", { projectId: project.id, mode: "missing_only" });
  if (phase === "prompts") await stop();
}

/* 7. New concepts found in the questions */
{
  const cands = (await pr.listCandidates(ctx, client.id, project.id)).filter((c) => c.status === "pending");
  if (cands.length) log("7. New concept review");
  const ents = await db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, client.id));
  for (const c of cands) {
    const d = Object.entries(CANDIDATE_DECISIONS).find(([n]) => same(n, c.name))?.[1];
    if (!d) {
      log(`  ! no decision for candidate "${c.name}" - add it to CANDIDATE_DECISIONS`);
      continue;
    }
    const target = d.mapTo ? ents.find((e) => same(e.name, d.mapTo!)) : undefined;
    await pr.resolveCandidate(ctx, client.id, c.id, d.action, { targetEntityId: target?.id, note: d.note, ...(d.definition ? { definition: d.definition } : {}) });
    log(`  ${c.name}: ${d.action}`);
  }
  // a concept approved here must be scored like the others
  const approvedIds = (await db.select().from(s.clientEntities).where(and(eq(s.clientEntities.clientId, client.id), eq(s.clientEntities.status, "approved")))).map((e) => e.id);
  const res = await db.select().from(s.entityWeightResults).where(eq(s.entityWeightResults.frameworkVersionId, fw.approved!.id));
  if (res.filter((r) => r.status === "approved").length < approvedIds.length) {
    await run("variable_mapping", { clientId: client.id, mode: "missing_only" });
    await wt.confirmMappings(ctx, client.id, fw.approved!.id, approvedIds);
    await wt.approveResults(ctx, client.id, fw.approved!.id, approvedIds);
  }
}

/* 8. Local context (Nagpur) */
[project] = await db.select().from(s.projects).where(eq(s.projects.id, project.id));
if (!project.contextApprovedAt) {
  log("8. Local context");
  const srcs = await db.select().from(s.contextSources).where(eq(s.contextSources.projectId, project.id));
  for (const url of EXAMPLE_SOURCES) {
    if (srcs.some((x) => x.url === url)) continue;
    try {
      const r = await cx.extractSource(ctx, project.id, url);
      log(`  source: ${r.title} (${r.chars} chars)`);
    } catch (e) {
      log(`  source ${url}: ${(e as Error).message}`);
    }
  }
  // the reviewer has read these public pages
  for (const x of await db.select().from(s.contextSources).where(eq(s.contextSources.projectId, project.id)))
    if (x.verificationStatus === "unverified") await cx.setSourceVerification(ctx, project.id, x.id, "verified");
  if (!(await db.select().from(s.contextInstances).where(eq(s.contextInstances.projectId, project.id))).length) await run("context_candidates", { projectId: project.id, mode: "full" });
  await run("context_applicability", { projectId: project.id, mode: "missing_only" });
  if (phase === "context") await stop();
  // reviewer additions, each with the source it was checked against
  const have = await db.select().from(s.contextInstances).where(eq(s.contextInstances.projectId, project.id));
  const cents = await db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, client.id));
  for (const a of CONTEXT_ADDITIONS) {
    if (have.some((h) => same(h.name, a.name))) continue;
    let excerpt = a.excerpt;
    if (a.fromClientWebsite) {
      const docs = await db.select().from(s.clientDocuments).where(eq(s.clientDocuments.clientId, client.id));
      const txt = docs.map((d) => d.textContent).join("\n");
      const at = txt.indexOf(a.fromClientWebsite);
      if (at < 0) {
        log(`  skipped "${a.name}": not found on the client website`);
        continue;
      }
      excerpt = txt.slice(Math.max(0, at - 120), at + 280).replace(/\s+/g, " ").trim();
    }
    const ent = cents.find((e) => same(e.name, a.entity) && e.status === "approved");
    const id = await cx.upsertInstance(ctx, project.id, { clientEntityId: ent?.id ?? null, contextType: a.contextType, name: a.name, relationship: a.relationship, applicability: "applicable", source: "manual" });
    const sid = await cx.addSource(ctx, project.id, { url: a.sourceUrl, title: a.name, text: excerpt, verified: true });
    await cx.linkSource(ctx, project.id, id, sid, excerpt);
    log(`  added "${a.name}"`);
  }
  const st = await cx.contextState(ctx, project.id);
  for (const i of st.instances.filter((i) => i.reviewStatus === "pending")) {
    const reject = Object.entries(CONTEXT_REJECTIONS).find(([n]) => same(n, i.name))?.[1];
    await cx.setInstanceReview(ctx, project.id, [i.id], reject ? "rejected" : "approved");
    if (reject) log(`  rejected "${i.name}": ${reject}`);
  }
  const fixes = st.applicability
    .map((a) => ({ a, fix: Object.entries(APPLICABILITY_FIXES).find(([n]) => same(n, a.entity.name))?.[1] }))
    .filter((x) => x.fix);
  if (fixes.length) await cx.setApplicability(ctx, project.id, fixes.map(({ a, fix }) => ({ entityId: a.entity.id, applicability: fix!.applicability, reason: fix!.reason })));
  // anything the AI left as "requires review" is applicable for a plot buyer in Nagpur unless listed above
  const left = st.applicability.filter((a) => !a.reviewed && !fixes.some((f) => f.a.entity.id === a.entity.id));
  if (left.length) await cx.setApplicability(ctx, project.id, left.map((a) => ({ entityId: a.entity.id, applicability: "applicable", reason: "Checked during review." })));
  await cx.confirmApplicability(ctx, project.id, st.applicability.map((a) => a.entity.id));
  await cx.approveContextLayer(ctx, project.id);
  log("  context approved");
}

/* 9. Relationships */
[project] = await db.select().from(s.projects).where(eq(s.projects.id, project.id));
if (!project.relationshipsApprovedAt) {
  log("9. Relationships");
  await run("relationship_generation", { projectId: project.id, mode: "missing_only" });
  if (phase === "relationships") await stop();
  const rels = await rel.listRelationships(ctx, project.id);
  const reject: string[] = [];
  const approve: string[] = [];
  for (const r of rels.filter((r) => r.reviewStatus === "pending")) {
    const names = [r.primary?.name ?? "", ...(r.supporting ?? []).map((x: { name: string }) => x.name)];
    const why = RELATIONSHIP_REJECTIONS.find((x) => names.some((n) => same(n, x.entity)) && (!x.with || names.some((n) => same(n, x.with!))) && (!x.contains || r.description.toLowerCase().includes(x.contains.toLowerCase())));
    (why ? reject : approve).push(r.id);
  }
  await rel.setRelationshipReview(ctx, project.id, approve, "approved");
  await rel.setRelationshipReview(ctx, project.id, reject, "rejected");
  await rel.approveRelationshipLayer(ctx, project.id);
  log(`  ${approve.length} approved, ${reject.length} rejected`);
}

/* 10. Topics, grouping, final review */
{
  const active = async () => (await db.select().from(s.topics).where(eq(s.topics.projectId, project.id))).filter((t) => !["rejected", "superseded"].includes(t.reviewStatus) && !t.mergedIntoId);
  if (!(await active()).some((t) => t.reviewStatus === "approved_for_export")) {
    log("10. Topics");
    await run("topic_generation", { projectId: project.id, mode: "missing_only" });
    if (phase === "topics") await stop();
    await run("prompt_topic_association", { projectId: project.id, mode: "missing_only" });
    await run("intent_routing", { projectId: project.id, mode: "missing_only" });
    // reviewer drops topics that break the brief
    for (const t of await active()) {
      const why = TOPIC_REJECTIONS.find((x) => t.narrowTopic.toLowerCase().includes(x.toLowerCase()));
      if (why) await tp.setTopicReview(ctx, project.id, [t.id], "rejected");
    }
    // grouping: the app finds look-alike topics, the AI explains each group, the reviewer decides
    if (!(await db.select().from(s.topicClusters).where(eq(s.topicClusters.projectId, project.id))).length) await tp.computeClusters(ctx, project.id);
    await run("topic_consolidation", { projectId: project.id, mode: "missing_only" });
    for (const c of await db.select().from(s.topicClusters).where(and(eq(s.topicClusters.projectId, project.id), eq(s.topicClusters.status, "pending")))) {
      const members = (await db.select().from(s.topicClusterMembers).where(eq(s.topicClusterMembers.clusterId, c.id))).map((m) => m.topicId);
      const dup = ["exact_duplicate", "near_duplicate", "geographic_duplicate"].includes(c.kind);
      const parent = (c.proposedTopic as { parentTopicId?: string } | null)?.parentTopicId;
      if (dup) await tp.resolveCluster(ctx, project.id, c.id, "merge");
      else if (c.kind === "parent_child" && parent && members.length === 2) await tp.resolveCluster(ctx, project.id, c.id, "make_child", { parentId: parent, childId: members.find((m) => m !== parent) });
      else await tp.resolveCluster(ctx, project.id, c.id, "keep_both");
      log(`  group ${c.code} (${c.kind}): ${dup ? "merged" : c.kind === "parent_child" && parent ? "parent/child" : "kept apart"}`);
    }
    const ok = (await active()).map((t) => t.id);
    await tp.setTopicReview(ctx, project.id, ok, "approved_for_export");
    log(`  ${ok.length} topics approved for export`);
  }
  // reviewer's rejections also apply after approval (re-runs pick up new entries in TOPIC_REJECTIONS)
  for (const t of await active()) {
    if (TOPIC_REJECTIONS.some((x) => t.narrowTopic.toLowerCase().includes(x.toLowerCase()))) {
      await tp.setTopicReview(ctx, project.id, [t.id], "rejected");
      log(`  rejected: ${t.narrowTopic}`);
    }
  }
}

/* 11. Second opinion: AI duplicate check and AI quality check, then the reviewer decides */
{
  const ts = await db.select().from(s.topics).where(eq(s.topics.projectId, project.id));
  if (!ts.some((t) => t.notes.includes("AI check:"))) {
    log("11. Quality checks");
    await run("topic_quality", { projectId: project.id, mode: "full" });
  }
  // reviewer accepts the check's entity corrections and rewrites what breaks the brief
  for (const t of await db.select().from(s.topics).where(eq(s.topics.projectId, project.id))) {
    // entity names can contain brackets ("Floor Space Index (FSI) / Plot Ratio"): read up to the line's last ")"
    const better = /\(better entity: (.+)\)\s*$/m.exec(t.notes)?.[1]?.trim();
    const rewrite = TOPIC_REWRITES.find((r) => t.narrowTopic.toLowerCase().includes(r.match.toLowerCase()));
    if (!better && !rewrite) continue;
    try {
      const notes = t.notes.replace(/^AI check:.*$/m, `AI check: fixed by reviewer${better ? ` (entity changed to ${better})` : " (reworded to fit the brief)"}`);
      await tp.updateTopic(ctx, project.id, t.id, { ...(better ? { primaryEntityName: better } : {}), ...(rewrite ? { narrowTopic: rewrite.narrow } : {}), notes });
      log(`  fixed ${t.code}: ${better ? `about ${better}` : rewrite!.narrow}`);
    } catch (e) {
      log(`  ${t.code}: ${(e as Error).message}`);
    }
  }
  if (!(await db.select().from(s.topicClusters).where(and(eq(s.topicClusters.projectId, project.id), eq(s.topicClusters.method, "ai")))).length)
    await run("topic_duplicates", { projectId: project.id, mode: "full" });
  if (phase === "checks") await stop();
  for (const c of await db.select().from(s.topicClusters).where(and(eq(s.topicClusters.projectId, project.id), eq(s.topicClusters.status, "pending")))) {
    const members = (await db.select().from(s.topicClusterMembers).where(eq(s.topicClusterMembers.clusterId, c.id))).map((m) => m.topicId);
    const mts = await db.select().from(s.topics).where(inArray(s.topics.id, members));
    // a member may already have been merged by an earlier group
    if (mts.some((t) => t.mergedIntoId || ["rejected", "superseded"].includes(t.reviewStatus))) {
      await tp.resolveCluster(ctx, project.id, c.id, "keep_both");
      continue;
    }
    const has = (words: string[]) => words.every((w) => mts.some((t) => t.narrowTopic.toLowerCase().includes(w.toLowerCase())));
    const keepApart = DUPLICATE_KEEP_APART.some(has);
    const forceMerge = DUPLICATE_MERGE.find((x) => has(x.topics));
    const parent = (c.proposedTopic as { parentTopicId?: string } | null)?.parentTopicId;
    let what = "kept apart";
    if (forceMerge) {
      await tp.resolveCluster(ctx, project.id, c.id, "merge", { narrowTopic: forceMerge.narrow });
      what = "merged";
    } else if (!keepApart && c.kind === "near_duplicate") {
      await tp.resolveCluster(ctx, project.id, c.id, "merge");
      what = "merged";
    } else if (!keepApart && c.kind === "parent_child" && parent && members.length === 2) {
      await tp.resolveCluster(ctx, project.id, c.id, "make_child", { parentId: parent, childId: members.find((m) => m !== parent) });
      what = "sub-topic";
    } else await tp.resolveCluster(ctx, project.id, c.id, "keep_both");
    log(`  group ${c.code} (${c.kind}): ${what} - ${mts.map((t) => t.code).join(" + ")}`);
  }
  // merged topics are new rows: approve them like the rest
  const fresh = (await db.select().from(s.topics).where(eq(s.topics.projectId, project.id))).filter((t) => !["rejected", "superseded", "approved_for_export"].includes(t.reviewStatus) && !t.mergedIntoId);
  if (fresh.length) await tp.setTopicReview(ctx, project.id, fresh.map((t) => t.id), "approved_for_export");
}

console.log("done");
await closeDb();