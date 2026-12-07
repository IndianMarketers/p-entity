/**
 * Workflow stage statuses (derived from data) and planning-coverage metrics.
 * Coverage percentages are planning metrics, NOT SEO performance evidence.
 */
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import { loadProject, type Ctx } from "../access";
import { currentFramework } from "./common";
import { coverageDistribution } from "@/lib/calc/weighting";
import { promptSummary } from "./prompts";

export type StageStatus = "not_started" | "in_progress" | "requires_review" | "approved" | "completed" | "failed" | "outdated" | "skipped";

export const STAGES = [
  { key: "business_context", label: "Business Context", href: "client" },
  { key: "entity_discovery", label: "Entity Discovery", href: "entities" },
  { key: "entity_approval", label: "Entity Approval", href: "entities" },
  { key: "decision_variables", label: "Decision Variables", href: "variables" },
  { key: "entity_weighting", label: "Entity Weighting", href: "weighting" },
  { key: "prompt_mapping", label: "Prompt Import and Mapping", href: "prompts" },
  { key: "new_entity_review", label: "New Entity Review", href: "prompts?tab=candidates" },
  { key: "context_mapping", label: "Context Mapping", href: "context" },
  { key: "relationships", label: "Entity Relationships", href: "relationships" },
  { key: "topic_generation", label: "Topic Generation", href: "topics" },
  { key: "topic_consolidation", label: "Topic Consolidation", href: "review?tab=consolidation" },
  { key: "final_review", label: "Final Review and Export", href: "review" },
] as const;

export const OPTIONAL_STAGES = new Set(["prompt_mapping", "new_entity_review", "context_mapping"]);

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 10000) / 100 : 0);

export async function projectMetrics(ctx: Ctx, projectId: string) {
  const { project, client } = await loadProject(ctx, projectId);
  const db = ctx.db;
  const ents = await db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, client.id));
  const approved = ents.filter((e) => e.status === "approved");
  const approvedIds = approved.map((e) => e.id);
  const masterCount = client.baseLibraryVersionId
    ? (await db.select({ n: sql<number>`count(*)::int` }).from(s.entities).where(eq(s.entities.libraryVersionId, client.baseLibraryVersionId)))[0].n
    : 0;
  const fw = await currentFramework(db, client.id);
  const vars = fw.approved ? await db.select().from(s.decisionVariables).where(eq(s.decisionVariables.frameworkVersionId, fw.approved.id)) : [];
  const draftVars = fw.draft ? await db.select().from(s.decisionVariables).where(eq(s.decisionVariables.frameworkVersionId, fw.draft.id)) : [];
  const results = fw.approved ? await db.select().from(s.entityWeightResults).where(eq(s.entityWeightResults.frameworkVersionId, fw.approved.id)) : [];
  const resApproved = results.filter((r) => approvedIds.includes(r.clientEntityId));
  const complete = resApproved.filter((r) => r.isComplete);
  const appl = await db.select().from(s.entityContextApplicability).where(eq(s.entityContextApplicability.projectId, projectId));
  const applApproved = appl.filter((a) => approvedIds.includes(a.clientEntityId));
  const applicabilityCounts = { applicable: 0, conditional: 0, not_applicable: 0, requires_review: 0 };
  for (const id of approvedIds) {
    const a = applApproved.find((x) => x.clientEntityId === id);
    applicabilityCounts[(a?.applicability ?? "requires_review") as keyof typeof applicabilityCounts]++;
  }
  const insts = await db.select().from(s.contextInstances).where(eq(s.contextInstances.projectId, projectId));
  const rels = await db.select().from(s.entityRelationships).where(eq(s.entityRelationships.projectId, projectId));
  const topics = await db.select().from(s.topics).where(eq(s.topics.projectId, projectId));
  const activeTopics = topics.filter((t) => !["rejected", "superseded"].includes(t.reviewStatus) && !t.mergedIntoId);
  const te = activeTopics.length ? await db.select().from(s.topicEntities).where(inArray(s.topicEntities.topicId, activeTopics.map((t) => t.id))) : [];
  const clusters = await db.select().from(s.topicClusters).where(eq(s.topicClusters.projectId, projectId));
  const pendingCands = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.newEntityCandidates)
    .where(and(eq(s.newEntityCandidates.clientId, client.id), eq(s.newEntityCandidates.status, "pending")));
  const ps = await promptSummary(ctx, projectId);
  const jobs = await db.select().from(s.aiGenerationJobs).where(eq(s.aiGenerationJobs.projectId, projectId));

  // Coverage definitions (see METHODOLOGY.md)
  const applicableIds = approvedIds.filter((id) => (applApproved.find((a) => a.clientEntityId === id)?.applicability ?? "requires_review") !== "not_applicable");
  const primaryCovered = new Set(activeTopics.map((t) => t.primaryEntityId).filter((id) => applicableIds.includes(id)));
  const anyCovered = new Set(te.map((x) => x.clientEntityId).filter((id) => applicableIds.includes(id)));
  const supportingOnly = [...anyCovered].filter((id) => !primaryCovered.has(id));

  const famCounts = new Map<string, number>();
  for (const e of approved) famCounts.set(e.familyName, (famCounts.get(e.familyName) ?? 0) + 1);
  const topicFamCoverage = [...famCounts.keys()].map((f) => {
    const famIds = approved.filter((e) => e.familyName === f).map((e) => e.id);
    return { family: f, entities: famIds.length, coveredAsPrimary: famIds.filter((id) => primaryCovered.has(id)).length, coveredAny: famIds.filter((id) => anyCovered.has(id)).length };
  });
  const group = (arr: string[]) => {
    const m = new Map<string, number>();
    for (const a of arr) m.set(a || "Unassigned", (m.get(a || "Unassigned") ?? 0) + 1);
    return [...m.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  };
  const weightedValues = complete.map((r) => Number(r.weightedCoverage));

  return {
    project,
    client,
    counts: {
      masterEntities: masterCount,
      clientEntities: ents.length,
      approvedEntities: approved.length,
      excludedEntities: ents.filter((e) => e.status === "excluded").length,
      pendingEntityReviews: ents.filter((e) => e.status === "pending").length,
      newEntityCandidates: pendingCands[0].n,
      approvedVariables: vars.length,
      decisionWeightTotal: vars.reduce((a, v) => a + Number(v.weight), 0),
      draftWeightTotal: draftVars.reduce((a, v) => a + Number(v.weight), 0),
      weightedEntities: complete.length,
      approvedWeightResults: resApproved.filter((r) => r.status === "approved").length,
      importedPrompts: ps.total,
      mappedPrompts: ps.mapped,
      contextInstances: insts.length,
      approvedContextInstances: insts.filter((i) => i.reviewStatus === "approved").length,
      ...applicabilityCounts,
      relationships: rels.length,
      approvedRelationships: rels.filter((r) => r.reviewStatus === "approved").length,
      generatedTopics: topics.filter((t) => t.source !== "consolidation").length,
      activeTopics: activeTopics.length,
      consolidatedTopics: topics.filter((t) => t.consolidationStatus === "consolidated").length,
      approvedForExport: topics.filter((t) => t.reviewStatus === "approved_for_export" && !t.mergedIntoId).length,
      pendingClusters: clusters.filter((c) => c.status === "pending").length,
      outdatedTopics: activeTopics.filter((t) => t.isOutdated).length,
    },
    coverage: {
      entityMapping: { value: pct(complete.length, approved.length), numerator: complete.length, denominator: approved.length },
      contextApplicabilityReview: {
        value: pct(applApproved.filter((a) => a.applicability !== "requires_review").length, approved.length),
        numerator: applApproved.filter((a) => a.applicability !== "requires_review").length,
        denominator: approved.length,
      },
      topicPrimary: { value: pct(primaryCovered.size, applicableIds.length), numerator: primaryCovered.size, denominator: applicableIds.length },
      topicAny: { value: pct(anyCovered.size, applicableIds.length), numerator: anyCovered.size, denominator: applicableIds.length },
      supportingOnly: supportingOnly.length,
      promptMapping: { value: ps.promptMappingCoverage, numerator: ps.mapped, denominator: ps.identifiable, requiresPreviousContext: ps.requiresPreviousContext, ambiguous: ps.ambiguous },
    },
    charts: {
      entitiesByFamily: [...famCounts.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
      weightedDistribution: coverageDistribution(weightedValues, 10),
      applicability: Object.entries(applicabilityCounts).map(([name, value]) => ({ name, value })),
      topicsByGenre: group(activeTopics.map((t) => t.contentGenre)),
      topicsByIntent: group(activeTopics.map((t) => t.searchIntent)),
      topicsByStage: group(activeTopics.map((t) => t.buyerStage)),
      topicCoverageByFamily: topicFamCoverage,
    },
    prompts: ps,
    jobs,
    framework: fw,
    clusters,
    topics,
    rels,
    insts,
  };
}

export async function projectStages(ctx: Ctx, projectId: string) {
  const m = await projectMetrics(ctx, projectId);
  const { project, client, counts, framework, jobs } = m;
  const flags = project.stageFlags ?? {};
  const profiles = await ctx.db.select().from(s.businessProfiles).where(eq(s.businessProfiles.clientId, client.id));
  const failedJob = (ops: string[]) => jobs.some((j) => ops.includes(j.operation) && j.status === "failed");
  const activeJob = (ops: string[]) => jobs.some((j) => ops.includes(j.operation) && ["queued", "processing"].includes(j.status));
  const ents = await ctx.db.select({ approvedAt: s.clientEntities.approvedAt }).from(s.clientEntities).where(and(eq(s.clientEntities.clientId, client.id), eq(s.clientEntities.status, "approved")));
  const lastEntityApproval = ents.reduce<Date | null>((mx, e) => (e.approvedAt && (!mx || e.approvedAt > mx) ? e.approvedAt : mx), null);

  const st: Record<string, StageStatus> = {};
  st.business_context = profiles.some((p) => p.status === "approved") ? "approved" : profiles.some((p) => p.status === "draft") ? "requires_review" : "not_started";
  st.entity_discovery = counts.clientEntities > 0 ? "completed" : "not_started";
  st.entity_approval = client.entitySetStatus === "approved" ? (counts.pendingEntityReviews ? "requires_review" : "approved") : counts.clientEntities ? "requires_review" : "not_started";
  st.decision_variables = framework.approved ? "approved" : framework.draft ? (Math.abs(counts.draftWeightTotal - 100) < 0.001 ? "requires_review" : "in_progress") : "not_started";
  st.entity_weighting = !framework.approved
    ? "not_started"
    : counts.approvedEntities && counts.approvedWeightResults === counts.approvedEntities
      ? "approved"
      : counts.weightedEntities === counts.approvedEntities && counts.approvedEntities > 0
        ? "requires_review"
        : counts.weightedEntities > 0 || activeJob(["variable_mapping"])
          ? "in_progress"
          : "not_started";
  if (failedJob(["variable_mapping"]) && st.entity_weighting !== "approved") st.entity_weighting = "failed";
  st.prompt_mapping = counts.importedPrompts === 0 ? "not_started" : m.prompts.unmapped + m.prompts.failed === 0 ? "completed" : "in_progress";
  if (failedJob(["prompt_mapping"]) && st.prompt_mapping !== "completed") st.prompt_mapping = "failed";
  st.new_entity_review = counts.newEntityCandidates > 0 ? "requires_review" : m.prompts.distinctNewEntityCandidates > 0 || st.prompt_mapping === "completed" ? "completed" : "not_started";
  st.context_mapping = project.contextApprovedAt
    ? lastEntityApproval && lastEntityApproval > project.contextApprovedAt
      ? "outdated"
      : "approved"
    : counts.contextInstances || counts.applicable + counts.conditional + counts.not_applicable
      ? "requires_review"
      : "not_started";
  st.relationships = project.relationshipsApprovedAt ? "approved" : counts.relationships ? "requires_review" : "not_started";
  st.topic_generation = counts.outdatedTopics ? "outdated" : counts.activeTopics ? "completed" : activeJob(["topic_generation"]) ? "in_progress" : "not_started";
  if (failedJob(["topic_generation"]) && !counts.activeTopics) st.topic_generation = "failed";
  st.topic_consolidation = counts.pendingClusters ? "requires_review" : m.clusters.length || counts.approvedForExport ? "completed" : "not_started";
  // done once every active topic has been signed off for export
  st.final_review = !counts.approvedForExport ? "not_started" : counts.approvedForExport >= counts.activeTopics ? "approved" : "in_progress";
  for (const k of Object.keys(st)) {
    if (flags[k]?.skipped) st[k] = "skipped";
    else if (flags[k]?.outdated && st[k] !== "not_started") st[k] = "outdated";
  }
  return STAGES.map((x) => ({ ...x, status: st[x.key], optional: OPTIONAL_STAGES.has(x.key), note: flags[x.key]?.note ?? "" }));
}

export async function agencyDashboard(ctx: Ctx) {
  const db = ctx.db;
  const clients = await db.select().from(s.clients).where(eq(s.clients.workspaceId, ctx.workspaceId));
  const clientIds = clients.map((c) => c.id);
  const projects = clientIds.length ? await db.select().from(s.projects).where(inArray(s.projects.clientId, clientIds)) : [];
  const libs = await db.select({ n: sql<number>`count(*)::int` }).from(s.entityLibraries).where(eq(s.entityLibraries.workspaceId, ctx.workspaceId));
  const projIds = projects.map((p) => p.id);
  const topicsByProject = projIds.length
    ? await db
        .select({ p: s.topics.projectId, n: sql<number>`count(*)::int`, approved: sql<number>`sum(case when ${s.topics.reviewStatus} = 'approved_for_export' and ${s.topics.mergedIntoId} is null then 1 else 0 end)::int` })
        .from(s.topics)
        .where(and(inArray(s.topics.projectId, projIds), notInArray(s.topics.reviewStatus, ["superseded"])))
        .groupBy(s.topics.projectId)
    : [];
  const pendingEntities = clientIds.length
    ? (await db.select({ n: sql<number>`count(*)::int` }).from(s.clientEntities).where(and(inArray(s.clientEntities.clientId, clientIds), eq(s.clientEntities.status, "pending"))))[0].n
    : 0;
  const pendingCands = clientIds.length
    ? (await db.select({ n: sql<number>`count(*)::int` }).from(s.newEntityCandidates).where(and(inArray(s.newEntityCandidates.clientId, clientIds), eq(s.newEntityCandidates.status, "pending"))))[0].n
    : 0;
  const pendingRels = projIds.length
    ? (await db.select({ n: sql<number>`count(*)::int` }).from(s.entityRelationships).where(and(inArray(s.entityRelationships.projectId, projIds), eq(s.entityRelationships.reviewStatus, "pending"))))[0].n
    : 0;
  const pendingClusters = projIds.length
    ? (await db.select({ n: sql<number>`count(*)::int` }).from(s.topicClusters).where(and(inArray(s.topicClusters.projectId, projIds), eq(s.topicClusters.status, "pending"))))[0].n
    : 0;
  const pendingProfiles = clientIds.length
    ? (await db.select({ n: sql<number>`count(*)::int` }).from(s.businessProfiles).where(and(inArray(s.businessProfiles.clientId, clientIds), eq(s.businessProfiles.status, "draft"))))[0].n
    : 0;
  const completed = topicsByProject.filter((t) => t.approved > 0).length;
  const recentJobs = await db.select().from(s.aiGenerationJobs).where(eq(s.aiGenerationJobs.workspaceId, ctx.workspaceId)).orderBy(sql`${s.aiGenerationJobs.createdAt} desc`).limit(8);
  return {
    totals: {
      clients: clients.length,
      projects: projects.length,
      libraries: libs[0].n,
      inProgress: projects.length - completed,
      completedTopicProjects: completed,
      pendingApprovals: pendingEntities + pendingCands + pendingRels + pendingClusters + pendingProfiles,
    },
    pending: { entities: pendingEntities, candidates: pendingCands, relationships: pendingRels, clusters: pendingClusters, profiles: pendingProfiles },
    projects: projects.map((p) => ({ ...p, clientName: clients.find((c) => c.id === p.clientId)?.name ?? "", topics: topicsByProject.find((t) => t.p === p.id)?.n ?? 0, approvedTopics: topicsByProject.find((t) => t.p === p.id)?.approved ?? 0 })),
    recentJobs,
  };
}
