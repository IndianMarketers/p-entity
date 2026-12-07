/**
 * Topic hypotheses (never SERP-validated here), prompt-to-topic links, review & consolidation.
 * Approved topics survive regeneration; merges never delete originals (lineage preserved).
 */
import { and, eq, inArray, notInArray, or } from "drizzle-orm";
import * as s from "@/db/schema";
import { audit, loadProject, type Ctx } from "../access";
import { badRequest, conflict, notFound } from "../errors";
import { code, currentFramework, entityCodeMap, nextCodeNumber, type Topic } from "./common";
import { DEPTHS, DESTINATIONS, INTENTS, PLACEMENTS } from "@/lib/ai/operations";
import { jaccard, normalizeText, splitList, stripTerms, textSimilarity, cosine } from "@/lib/text";
import { topicEntityCount } from "@/lib/calc/weighting";

export const ACTIVE_EXCLUDED = ["rejected", "superseded"];

export interface TopicInput {
  relationshipId?: string | null;
  primaryEntityId: string;
  supportingEntityIds?: string[];
  contextInstanceIds?: string[];
  topicType: "generic" | "context_specific";
  attribute?: string;
  broadTopic: string;
  mediumTopic: string;
  narrowTopic: string;
  searchIntent?: string;
  buyerStage?: string;
  contentGenre?: string;
  topicDepth?: string;
  contentRole?: string;
  anchorConcept?: string;
  reason?: string;
  promptLinks?: Array<{ promptId: string; placement?: string }>;
  targetUrl?: string;
  source?: string;
  runId?: string | null;
  relationshipSource?: string;
  notes?: string;
}

export function topicSignature(primaryId: string, narrow: string, type: string) {
  return `${primaryId}|${type}|${normalizeText(narrow)}`;
}

async function topicGates(ctx: Ctx, projectId: string) {
  const { project, client } = await loadProject(ctx, projectId, true);
  const flags = project.stageFlags ?? {};
  return { project, client, contextApproved: !!project.contextApprovedAt, contextSkipped: !!flags.context_mapping?.skipped };
}

/** Validates every ID against approved project/client data before insert. Returns null when skipped as duplicate. */
export async function createTopic(ctx: Ctx, projectId: string, input: TopicInput): Promise<{ id: string | null; skipped?: string }> {
  const { project, client, contextApproved } = await topicGates(ctx, projectId);
  const supporting = [...new Set((input.supportingEntityIds ?? []).filter((x) => x && x !== input.primaryEntityId))];
  const all = [input.primaryEntityId, ...supporting];
  const ents = await ctx.db.select().from(s.clientEntities).where(and(eq(s.clientEntities.clientId, client.id), inArray(s.clientEntities.id, all)));
  if (ents.length !== all.length) throw badRequest("Topic references unknown entity IDs.");
  const bad = ents.filter((e) => e.status !== "approved");
  if (bad.length) throw badRequest(`Topics may only use approved entities (not ${bad.map((e) => `${e.code}:${e.status}`).join(", ")}).`);
  if (input.topicType === "context_specific" && !contextApproved) throw badRequest("Context-specific topics require an approved context layer for this project.");
  for (const f of ["broadTopic", "mediumTopic", "narrowTopic"] as const) if (!input[f]?.trim()) throw badRequest(`${f} is required.`);
  // applicability: never use entities marked not applicable in this project
  const na = await ctx.db
    .select()
    .from(s.entityContextApplicability)
    .where(and(eq(s.entityContextApplicability.projectId, projectId), inArray(s.entityContextApplicability.clientEntityId, all), eq(s.entityContextApplicability.applicability, "not_applicable")));
  if (na.some((x) => x.clientEntityId === input.primaryEntityId)) throw badRequest("The primary entity is marked Not Applicable for this project.");
  const sig = topicSignature(input.primaryEntityId, input.narrowTopic, input.topicType);
  const [dup] = await ctx.db
    .select()
    .from(s.topics)
    .where(and(eq(s.topics.projectId, projectId), eq(s.topics.signature, sig), notInArray(s.topics.reviewStatus, ACTIVE_EXCLUDED)))
    .limit(1);
  if (dup) return { id: null, skipped: `Duplicate of ${dup.code}` };
  const n = await nextCodeNumber(ctx.db, s.topics, s.topics.code, s.topics.projectId, projectId, "T");
  const ctxIds = input.contextInstanceIds?.length
    ? (await ctx.db.select().from(s.contextInstances).where(and(eq(s.contextInstances.projectId, projectId), inArray(s.contextInstances.id, input.contextInstanceIds)))).filter((c) => c.reviewStatus !== "rejected")
    : [];
  const targetUrl = input.targetUrl ?? project.targetUrl ?? "";
  const [t] = await ctx.db
    .insert(s.topics)
    .values({
      projectId,
      code: code("T", n, 4),
      runId: input.runId ?? null,
      relationshipId: input.relationshipId ?? null,
      topicType: input.topicType,
      primaryEntityId: input.primaryEntityId,
      attribute: input.attribute ?? "",
      broadTopic: input.broadTopic.trim(),
      mediumTopic: input.mediumTopic.trim(),
      narrowTopic: input.narrowTopic.trim(),
      topicDepth: DEPTHS.includes(input.topicDepth as never) ? input.topicDepth! : "focused",
      searchIntent: INTENTS.includes(input.searchIntent as never) ? input.searchIntent! : "requires_review",
      buyerStage: input.buyerStage ?? "",
      contentGenre: input.contentGenre ?? "",
      contentRole: DESTINATIONS.includes(input.contentRole as never) ? input.contentRole! : "requires_manual_validation",
      targetUrl,
      anchorConcept: input.anchorConcept ?? "",
      contextLabel: input.topicType === "context_specific" ? [project.city || project.name, ...ctxIds.map((c) => c.name)].filter(Boolean).join("; ") : "Generic",
      reason: input.reason ?? "",
      relationshipSource: input.relationshipSource ?? "",
      source: input.source ?? "manual",
      signature: sig,
      notes: input.notes ?? "",
    })
    .returning();
  for (const e of supporting) await ctx.db.insert(s.topicEntities).values({ topicId: t.id, clientEntityId: e, role: "supporting" });
  await ctx.db.insert(s.topicEntities).values({ topicId: t.id, clientEntityId: input.primaryEntityId, role: "primary" });
  for (const c of ctxIds) await ctx.db.insert(s.topicContexts).values({ topicId: t.id, contextInstanceId: c.id });
  if (input.promptLinks?.length) {
    const pids = input.promptLinks.map((p) => p.promptId);
    const valid = new Set((await ctx.db.select({ id: s.prompts.id }).from(s.prompts).where(and(eq(s.prompts.projectId, projectId), inArray(s.prompts.id, pids)))).map((x) => x.id));
    for (const p of input.promptLinks)
      if (valid.has(p.promptId))
        await ctx.db
          .insert(s.topicPrompts)
          .values({ topicId: t.id, promptId: p.promptId, placement: PLACEMENTS.includes(p.placement as never) ? p.placement! : "requires_review" })
          .onConflictDoNothing();
  }
  if (targetUrl) await ctx.db.insert(s.topicTargetPages).values({ topicId: t.id, url: targetUrl, context: project.name, anchorConcept: input.anchorConcept ?? "", isPrimary: true }).onConflictDoNothing();
  await history(ctx, t.id, "created");
  return { id: t.id };
}

async function history(ctx: Ctx, topicId: string, action: string) {
  const [t] = await ctx.db.select().from(s.topics).where(eq(s.topics.id, topicId)).limit(1);
  if (!t) return;
  const { createdAt: _c, updatedAt: _u, ...snap } = t;
  await ctx.db.insert(s.topicReviewHistory).values({ topicId, action, snapshot: snap as Record<string, unknown>, changedBy: ctx.userId });
}

async function loadTopic(ctx: Ctx, projectId: string, id: string) {
  const [t] = await ctx.db.select().from(s.topics).where(and(eq(s.topics.id, id), eq(s.topics.projectId, projectId))).limit(1);
  if (!t) throw notFound("Topic");
  return t;
}

export async function updateTopic(ctx: Ctx, projectId: string, id: string, patch: Partial<TopicInput> & { reviewStatus?: string; consolidationStatus?: string; primaryEntityName?: string }) {
  const { client } = await loadProject(ctx, projectId, true);
  const t = await loadTopic(ctx, projectId, id);
  const set: Partial<typeof s.topics.$inferInsert> = { updatedAt: new Date(), version: t.version + 1 };
  // change what the topic is mainly about (by id, or by entity name as typed in the edit form)
  let newPrimary: string | null = null;
  if (patch.primaryEntityId && patch.primaryEntityId !== t.primaryEntityId) newPrimary = patch.primaryEntityId;
  else if (patch.primaryEntityName?.trim()) {
    const want = normalizeText(patch.primaryEntityName);
    const ents = await ctx.db.select().from(s.clientEntities).where(and(eq(s.clientEntities.clientId, client.id), eq(s.clientEntities.status, "approved")));
    const e = ents.find((x) => normalizeText(x.name) === want);
    if (!e) throw badRequest(`"${patch.primaryEntityName}" is not an approved entity of this client - check the spelling on the Entities page.`);
    if (e.id !== t.primaryEntityId) newPrimary = e.id;
  }
  if (newPrimary) {
    const [e] = await ctx.db.select().from(s.clientEntities).where(and(eq(s.clientEntities.id, newPrimary), eq(s.clientEntities.clientId, client.id)));
    if (!e || e.status !== "approved") throw badRequest("The primary entity must be an approved entity of this client.");
    set.primaryEntityId = newPrimary;
    await ctx.db.delete(s.topicEntities).where(and(eq(s.topicEntities.topicId, id), inArray(s.topicEntities.clientEntityId, [t.primaryEntityId, newPrimary])));
    await ctx.db.insert(s.topicEntities).values({ topicId: id, clientEntityId: newPrimary, role: "primary" });
    // the old primary stays linked as supporting
    await ctx.db.insert(s.topicEntities).values({ topicId: id, clientEntityId: t.primaryEntityId, role: "supporting" }).onConflictDoNothing();
    set.signature = topicSignature(newPrimary, patch.narrowTopic ?? t.narrowTopic, patch.topicType ?? t.topicType);
  }
  for (const k of ["broadTopic", "mediumTopic", "narrowTopic", "attribute", "buyerStage", "contentGenre", "anchorConcept", "reason", "notes", "targetUrl"] as const)
    if (patch[k] !== undefined) (set as Record<string, unknown>)[k] = patch[k];
  if (patch.searchIntent !== undefined) set.searchIntent = INTENTS.includes(patch.searchIntent as never) ? patch.searchIntent : t.searchIntent;
  if (patch.topicDepth !== undefined) set.topicDepth = DEPTHS.includes(patch.topicDepth as never) ? patch.topicDepth : t.topicDepth;
  if (patch.contentRole !== undefined) set.contentRole = DESTINATIONS.includes(patch.contentRole as never) ? patch.contentRole : t.contentRole;
  if (patch.topicType !== undefined) {
    if (patch.topicType === "context_specific") {
      const [p] = await ctx.db.select().from(s.projects).where(eq(s.projects.id, projectId));
      if (!p.contextApprovedAt) throw badRequest("Context-specific topics require an approved context layer.");
    }
    set.topicType = patch.topicType;
  }
  if (patch.supportingEntityIds) {
    const sup = [...new Set(patch.supportingEntityIds.filter((x) => x !== t.primaryEntityId))];
    const ents = sup.length ? await ctx.db.select().from(s.clientEntities).where(and(eq(s.clientEntities.clientId, client.id), inArray(s.clientEntities.id, sup))) : [];
    if (ents.length !== sup.length || ents.some((e) => e.status !== "approved")) throw badRequest("Supporting entities must be approved.");
    await ctx.db.delete(s.topicEntities).where(and(eq(s.topicEntities.topicId, id), eq(s.topicEntities.role, "supporting")));
    for (const e of sup) await ctx.db.insert(s.topicEntities).values({ topicId: id, clientEntityId: e, role: "supporting" });
  }
  if (!newPrimary && (patch.narrowTopic || patch.topicType)) set.signature = topicSignature(t.primaryEntityId, patch.narrowTopic ?? t.narrowTopic, patch.topicType ?? t.topicType);
  if (patch.targetUrl) await ctx.db.insert(s.topicTargetPages).values({ topicId: id, url: patch.targetUrl, isPrimary: true, anchorConcept: patch.anchorConcept ?? t.anchorConcept }).onConflictDoNothing();
  await ctx.db.update(s.topics).set(set).where(eq(s.topics.id, id));
  await history(ctx, id, "edited");
}

const REVIEW = ["candidate", "approved_for_export", "rejected", "needs_review"];

export async function setTopicReview(ctx: Ctx, projectId: string, ids: string[], status: string) {
  await loadProject(ctx, projectId, true);
  if (!REVIEW.includes(status)) throw badRequest("Invalid review status.");
  if (!ids.length) return 0;
  const ts = await ctx.db.select().from(s.topics).where(and(eq(s.topics.projectId, projectId), inArray(s.topics.id, ids)));
  if (status === "approved_for_export") {
    const merged = ts.filter((t) => t.mergedIntoId);
    if (merged.length) throw conflict(`${merged.map((t) => t.code).join(", ")} were merged into another topic; approve the consolidated topic instead.`);
  }
  await ctx.db.update(s.topics).set({ reviewStatus: status, updatedAt: new Date() }).where(and(eq(s.topics.projectId, projectId), inArray(s.topics.id, ids)));
  for (const t of ts) await history(ctx, t.id, `review:${status}`);
  await audit(ctx, `topics.review_${status}`, "topic", ids.join(","), { count: ids.length }, { projectId });
  return ts.length;
}

export async function restoreTopic(ctx: Ctx, projectId: string, id: string) {
  await loadProject(ctx, projectId, true);
  const t = await loadTopic(ctx, projectId, id);
  await ctx.db
    .update(s.topics)
    .set({ reviewStatus: "candidate", mergedIntoId: null, sectionOfTopicId: null, consolidationStatus: "unique_candidate", updatedAt: new Date(), version: t.version + 1 })
    .where(eq(s.topics.id, id));
  await history(ctx, id, "restored");
}

/** Regeneration support: supersede (not delete) non-approved, non-rejected candidates in a scope. */
export async function supersedeCandidates(ctx: Ctx, projectId: string, scope: { primaryEntityIds?: string[]; familyName?: string; contextInstanceId?: string; topicIds?: string[] }) {
  const { client } = await loadProject(ctx, projectId, true);
  let ts = await ctx.db.select().from(s.topics).where(and(eq(s.topics.projectId, projectId), inArray(s.topics.reviewStatus, ["candidate", "needs_review"])));
  if (scope.topicIds) ts = ts.filter((t) => scope.topicIds!.includes(t.id));
  if (scope.primaryEntityIds) ts = ts.filter((t) => scope.primaryEntityIds!.includes(t.primaryEntityId));
  if (scope.familyName) {
    const ents = await ctx.db.select().from(s.clientEntities).where(and(eq(s.clientEntities.clientId, client.id), eq(s.clientEntities.familyName, scope.familyName)));
    const set = new Set(ents.map((e) => e.id));
    ts = ts.filter((t) => set.has(t.primaryEntityId));
  }
  if (scope.contextInstanceId) {
    const links = await ctx.db.select().from(s.topicContexts).where(eq(s.topicContexts.contextInstanceId, scope.contextInstanceId));
    const set = new Set(links.map((l) => l.topicId));
    ts = ts.filter((t) => set.has(t.id));
  }
  if (ts.length) await ctx.db.update(s.topics).set({ reviewStatus: "superseded", updatedAt: new Date() }).where(inArray(s.topics.id, ts.map((t) => t.id)));
  return ts.length;
}

export async function setTopicPrompts(ctx: Ctx, projectId: string, topicId: string, links: Array<{ promptId: string; placement: string; suggestedDestination?: string }>) {
  await loadProject(ctx, projectId, true);
  await loadTopic(ctx, projectId, topicId);
  const pids = links.map((l) => l.promptId);
  const valid = pids.length ? new Set((await ctx.db.select({ id: s.prompts.id }).from(s.prompts).where(and(eq(s.prompts.projectId, projectId), inArray(s.prompts.id, pids)))).map((p) => p.id)) : new Set<string>();
  await ctx.db.delete(s.topicPrompts).where(eq(s.topicPrompts.topicId, topicId));
  for (const l of links)
    if (valid.has(l.promptId))
      await ctx.db.insert(s.topicPrompts).values({
        topicId,
        promptId: l.promptId,
        placement: PLACEMENTS.includes(l.placement as never) ? l.placement : "requires_review",
        suggestedDestination: l.suggestedDestination ?? "",
      });
  await history(ctx, topicId, "prompts_updated");
}

export async function setTopicTargets(ctx: Ctx, projectId: string, topicId: string, pages: Array<{ url: string; context?: string; anchorConcept?: string; isPrimary?: boolean }>) {
  await loadProject(ctx, projectId, true);
  await loadTopic(ctx, projectId, topicId);
  await ctx.db.delete(s.topicTargetPages).where(eq(s.topicTargetPages.topicId, topicId));
  for (const p of pages) {
    new URL(p.url);
    await ctx.db.insert(s.topicTargetPages).values({ topicId, url: p.url, context: p.context ?? "", anchorConcept: p.anchorConcept ?? "", isPrimary: !!p.isPrimary }).onConflictDoNothing();
  }
  const primary = pages.find((p) => p.isPrimary) ?? pages[0];
  await ctx.db.update(s.topics).set({ targetUrl: primary?.url ?? "", anchorConcept: primary?.anchorConcept ?? "" }).where(eq(s.topics.id, topicId));
}

export async function topicHistory(ctx: Ctx, projectId: string, topicId: string) {
  await loadProject(ctx, projectId);
  await loadTopic(ctx, projectId, topicId);
  return ctx.db.select().from(s.topicReviewHistory).where(eq(s.topicReviewHistory.topicId, topicId)).orderBy(s.topicReviewHistory.createdAt);
}

export async function listTopics(ctx: Ctx, projectId: string, opts: { includeInactive?: boolean } = {}) {
  const { client, project } = await loadProject(ctx, projectId);
  const ts = await ctx.db.select().from(s.topics).where(eq(s.topics.projectId, projectId)).orderBy(s.topics.code);
  const list = opts.includeInactive ? ts : ts.filter((t) => t.reviewStatus !== "superseded");
  const ids = list.map((t) => t.id);
  const te = ids.length ? await ctx.db.select().from(s.topicEntities).where(inArray(s.topicEntities.topicId, ids)) : [];
  const tp = ids.length
    ? await ctx.db
        .select({ tid: s.topicPrompts.topicId, id: s.prompts.id, code: s.prompts.code, text: s.prompts.promptText, placement: s.topicPrompts.placement, dest: s.topicPrompts.suggestedDestination })
        .from(s.topicPrompts)
        .innerJoin(s.prompts, eq(s.prompts.id, s.topicPrompts.promptId))
        .where(inArray(s.topicPrompts.topicId, ids))
    : [];
  const tc = ids.length
    ? await ctx.db
        .select({ tid: s.topicContexts.topicId, id: s.contextInstances.id, code: s.contextInstances.code, name: s.contextInstances.name })
        .from(s.topicContexts)
        .innerJoin(s.contextInstances, eq(s.contextInstances.id, s.topicContexts.contextInstanceId))
        .where(inArray(s.topicContexts.topicId, ids))
    : [];
  const ttp = ids.length ? await ctx.db.select().from(s.topicTargetPages).where(inArray(s.topicTargetPages.topicId, ids)) : [];
  const ents = await ctx.db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, client.id));
  const entById = new Map(ents.map((e) => [e.id, e]));
  const fw = await currentFramework(ctx.db, client.id);
  const weights = fw.approved ? await ctx.db.select().from(s.entityWeightResults).where(eq(s.entityWeightResults.frameworkVersionId, fw.approved.id)) : [];
  const wById = new Map(weights.map((w) => [w.clientEntityId, Number(w.weightedCoverage)]));
  const rels = ids.length ? await ctx.db.select({ id: s.entityRelationships.id, code: s.entityRelationships.code, source: s.entityRelationships.source }).from(s.entityRelationships).where(eq(s.entityRelationships.projectId, projectId)) : [];
  const relById = new Map(rels.map((r) => [r.id, r]));
  const codeById = new Map(ts.map((t) => [t.id, t.code]));
  return list.map((t) => {
    const p = entById.get(t.primaryEntityId);
    const sup = te.filter((x) => x.topicId === t.id && x.role === "supporting").map((x) => entById.get(x.clientEntityId)).filter(Boolean);
    const rel = t.relationshipId ? relById.get(t.relationshipId) : undefined;
    return {
      ...t,
      client: client.name,
      project: project.name,
      primary: p ? { id: p.id, code: p.code, name: p.name, family: p.familyName } : null,
      primaryWeight: wById.get(t.primaryEntityId) ?? null,
      supporting: sup.map((e) => ({ id: e!.id, code: e!.code, name: e!.name, weight: wById.get(e!.id) ?? null })),
      entityCount: topicEntityCount(t.primaryEntityId, sup.map((e) => e!.id)),
      prompts: tp.filter((x) => x.tid === t.id),
      contexts: tc.filter((x) => x.tid === t.id),
      targets: ttp.filter((x) => x.topicId === t.id),
      relationshipCode: rel?.code ?? "",
      relationshipSource: t.relationshipSource || rel?.source || t.source,
      parentCode: t.parentTopicId ? codeById.get(t.parentTopicId) ?? "" : "",
      sectionOfCode: t.sectionOfTopicId ? codeById.get(t.sectionOfTopicId) ?? "" : "",
      mergedIntoCode: t.mergedIntoId ? codeById.get(t.mergedIntoId) ?? "" : "",
      lineageCodes: t.lineage.map((x) => codeById.get(x) ?? x),
    };
  });
}

/* ------------------------------ Consolidation ------------------------------ */

export interface ConsolidationOptions {
  threshold?: number; // lexical / combined similarity threshold (0-1)
  embeddingThreshold?: number;
  embeddings?: Map<string, number[]>;
}

export async function computeClusters(ctx: Ctx, projectId: string, opts: ConsolidationOptions = {}) {
  const { project } = await loadProject(ctx, projectId, true);
  const threshold = opts.threshold ?? 0.6;
  const embTh = opts.embeddingThreshold ?? 0.88;
  const ts = (await ctx.db.select().from(s.topics).where(eq(s.topics.projectId, projectId))).filter((t) => !ACTIVE_EXCLUDED.includes(t.reviewStatus) && !t.mergedIntoId);
  const te = ts.length ? await ctx.db.select().from(s.topicEntities).where(inArray(s.topicEntities.topicId, ts.map((t) => t.id))) : [];
  const ctxNames = (await ctx.db.select({ name: s.contextInstances.name }).from(s.contextInstances).where(eq(s.contextInstances.projectId, projectId))).map((c) => c.name);
  const locTerms = [project.city, project.locality, project.state, project.name, ...ctxNames].filter(Boolean);
  const entSets = new Map(ts.map((t) => [t.id, te.filter((x) => x.topicId === t.id).map((x) => x.clientEntityId)]));
  const pairs: Array<{ a: Topic; b: Topic; kind: string; sim: number; method: string; reasoning: string }> = [];
  for (let i = 0; i < ts.length; i++) {
    for (let j = i + 1; j < ts.length; j++) {
      const a = ts[i],
        b = ts[j];
      const na = normalizeText(a.narrowTopic),
        nb = normalizeText(b.narrowTopic);
      const lex = textSimilarity(a.narrowTopic, b.narrowTopic);
      const strippedA = stripTerms(a.narrowTopic, locTerms),
        strippedB = stripTerms(b.narrowTopic, locTerms);
      const geo = textSimilarity(strippedA, strippedB);
      const ea = entSets.get(a.id) ?? [],
        eb = entSets.get(b.id) ?? [];
      const ent = jaccard(ea, eb);
      const emb = opts.embeddings?.get(a.id) && opts.embeddings?.get(b.id) ? cosine(opts.embeddings.get(a.id)!, opts.embeddings.get(b.id)!) : null;
      const combined = emb !== null ? 0.6 * emb + 0.25 * lex + 0.15 * ent : 0.65 * lex + 0.35 * ent;
      let kind = "";
      let reasoning = "";
      if (na === nb) {
        kind = "exact_duplicate";
        reasoning = "Identical narrow topic text after normalisation.";
      } else if (strippedA && strippedA === strippedB && a.topicType === b.topicType) {
        kind = "geographic_duplicate";
        reasoning = "Same topic once location / context names are removed.";
      } else if (a.topicType !== b.topicType && geo >= 0.75) {
        kind = "generic_across_contexts";
        reasoning = `A generic and a context-specific candidate cover the same question (similarity without location terms ${geo.toFixed(2)}).`;
      } else if (emb !== null && emb >= embTh) {
        kind = emb >= 0.95 ? "near_duplicate" : "shared_intent";
        reasoning = `Embedding cosine similarity ${emb.toFixed(3)}; lexical ${lex.toFixed(2)}; entity overlap ${ent.toFixed(2)}.`;
      } else if (lex >= 0.85) {
        kind = "near_duplicate";
        reasoning = `Lexical similarity ${lex.toFixed(2)}; entity overlap ${ent.toFixed(2)}.`;
      } else if (combined >= threshold) {
        const subset = ea.length && eb.length && (ea.every((x) => eb.includes(x)) || eb.every((x) => ea.includes(x))) && ea.length !== eb.length;
        kind = subset ? "parent_child" : normalizeText(a.mediumTopic) === normalizeText(b.mediumTopic) ? "possible_section" : "shared_intent";
        reasoning = `Combined similarity ${combined.toFixed(2)} (lexical ${lex.toFixed(2)}, entity overlap ${ent.toFixed(2)})${subset ? "; one topic's entities are a subset of the other's" : ""}.`;
      }
      if (kind) pairs.push({ a, b, kind, sim: emb ?? Math.max(lex, geo), method: emb !== null ? "embedding" : "lexical", reasoning });
    }
  }
  // existing pending/resolved clusters: skip identical member sets
  const existing = await ctx.db.select().from(s.topicClusters).where(eq(s.topicClusters.projectId, projectId));
  const members = existing.length ? await ctx.db.select().from(s.topicClusterMembers).where(inArray(s.topicClusterMembers.clusterId, existing.map((c) => c.id))) : [];
  const keyOf = (ids: string[]) => [...ids].sort().join("|");
  const existingKeys = new Set(existing.map((c) => keyOf(members.filter((m) => m.clusterId === c.id).map((m) => m.topicId))));
  let n = await nextCodeNumber(ctx.db, s.topicClusters, s.topicClusters.code, s.topicClusters.projectId, projectId, "G");
  let created = 0;
  const statusFor: Record<string, string> = {
    exact_duplicate: "potential_duplicate",
    near_duplicate: "potential_duplicate",
    geographic_duplicate: "potential_duplicate",
    generic_across_contexts: "potential_merge",
    shared_intent: "potential_merge",
    parent_child: "parent_topic",
    possible_section: "possible_section",
  };
  for (const p of pairs) {
    const key = keyOf([p.a.id, p.b.id]);
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    const [c] = await ctx.db
      .insert(s.topicClusters)
      .values({
        projectId,
        code: code("G", n++, 4),
        kind: p.kind,
        similarity: p.sim,
        method: p.method,
        reasoning: p.reasoning,
        proposedTopic: { narrowTopic: p.a.narrowTopic.length >= p.b.narrowTopic.length ? p.a.narrowTopic : p.b.narrowTopic, mediumTopic: p.a.mediumTopic },
      })
      .returning();
    await ctx.db.insert(s.topicClusterMembers).values([
      { clusterId: c.id, topicId: p.a.id },
      { clusterId: c.id, topicId: p.b.id },
    ]);
    for (const t of [p.a, p.b])
      if (["unique_candidate", "requires_manual_serp_validation"].includes(t.consolidationStatus))
        await ctx.db.update(s.topics).set({ consolidationStatus: statusFor[p.kind] ?? "potential_merge" }).where(eq(s.topics.id, t.id));
    created++;
  }
  return { compared: ts.length, clustersCreated: created, method: opts.embeddings ? "embedding+lexical" : "lexical+entity-overlap" };
}

/**
 * Adds one group of look-alike topics for the reviewer (used by the AI duplicate check).
 * Returns false when a group with exactly these topics already exists.
 */
export async function addTopicGroup(ctx: Ctx, projectId: string, g: { kind: string; members: string[]; keep: Topic; reasoning: string }) {
  const existing = await ctx.db.select({ id: s.topicClusters.id }).from(s.topicClusters).where(eq(s.topicClusters.projectId, projectId));
  const mem = existing.length ? await ctx.db.select().from(s.topicClusterMembers).where(inArray(s.topicClusterMembers.clusterId, existing.map((c) => c.id))) : [];
  const key = [...g.members].sort().join("|");
  const keys = new Set(existing.map((c) => mem.filter((m) => m.clusterId === c.id).map((m) => m.topicId).sort().join("|")));
  if (keys.has(key)) return false;
  const n = await nextCodeNumber(ctx.db, s.topicClusters, s.topicClusters.code, s.topicClusters.projectId, projectId, "G");
  const [c] = await ctx.db
    .insert(s.topicClusters)
    .values({
      projectId,
      code: code("G", n, 4),
      kind: g.kind,
      similarity: 1,
      method: "ai",
      reasoning: g.reasoning,
      proposedTopic: { narrowTopic: g.keep.narrowTopic, mediumTopic: g.keep.mediumTopic, ...(g.kind === "parent_child" ? { parentTopicId: g.keep.id } : {}) },
    })
    .returning();
  await ctx.db.insert(s.topicClusterMembers).values(g.members.map((topicId) => ({ clusterId: c.id, topicId })));
  const status = g.kind === "near_duplicate" ? "potential_duplicate" : g.kind === "parent_child" ? "parent_topic" : "potential_merge";
  await ctx.db
    .update(s.topics)
    .set({ consolidationStatus: status })
    .where(and(inArray(s.topics.id, g.members), inArray(s.topics.consolidationStatus, ["unique_candidate", "requires_manual_serp_validation"])));
  return true;
}

export async function listClusters(ctx: Ctx, projectId: string) {
  await loadProject(ctx, projectId);
  const cs = await ctx.db.select().from(s.topicClusters).where(eq(s.topicClusters.projectId, projectId)).orderBy(s.topicClusters.code);
  const ms = cs.length ? await ctx.db.select().from(s.topicClusterMembers).where(inArray(s.topicClusterMembers.clusterId, cs.map((c) => c.id))) : [];
  const ts = ms.length ? await ctx.db.select().from(s.topics).where(inArray(s.topics.id, [...new Set(ms.map((m) => m.topicId))])) : [];
  const byId = new Map(ts.map((t) => [t.id, t]));
  const resultCodes = cs.filter((c) => c.resultTopicId).length
    ? new Map((await ctx.db.select({ id: s.topics.id, code: s.topics.code }).from(s.topics).where(inArray(s.topics.id, cs.filter((c) => c.resultTopicId).map((c) => c.resultTopicId!)))).map((x) => [x.id, x.code]))
    : new Map<string, string>();
  return cs.map((c) => ({
    ...c,
    resultTopicCode: c.resultTopicId ? resultCodes.get(c.resultTopicId) ?? "" : "",
    members: ms
      .filter((m) => m.clusterId === c.id)
      .map((m) => byId.get(m.topicId))
      .filter(Boolean)
      .map((t) => ({ id: t!.id, code: t!.code, narrowTopic: t!.narrowTopic, mediumTopic: t!.mediumTopic, topicType: t!.topicType, reviewStatus: t!.reviewStatus, consolidationStatus: t!.consolidationStatus })),
  }));
}

export async function resolveCluster(
  ctx: Ctx,
  projectId: string,
  clusterId: string,
  action: "keep_both" | "merge" | "make_child" | "mark_section" | "reject_member" | "requires_serp" | "reopen",
  opts: { parentId?: string; childId?: string; topicId?: string; narrowTopic?: string; mediumTopic?: string; broadTopic?: string } = {},
) {
  await loadProject(ctx, projectId, true);
  const [c] = await ctx.db.select().from(s.topicClusters).where(and(eq(s.topicClusters.id, clusterId), eq(s.topicClusters.projectId, projectId))).limit(1);
  if (!c) throw notFound("Consolidation group");
  if (c.status === "resolved" && action !== "reopen") throw conflict("Already resolved. Reopen first.");
  const memberIds = (await ctx.db.select().from(s.topicClusterMembers).where(eq(s.topicClusterMembers.clusterId, clusterId))).map((m) => m.topicId);
  const members = await ctx.db.select().from(s.topics).where(inArray(s.topics.id, memberIds));
  let resultTopicId: string | null = null;
  const setStatus = async (ids: string[], consolidationStatus: string, extra: Partial<typeof s.topics.$inferInsert> = {}) => {
    if (ids.length) await ctx.db.update(s.topics).set({ consolidationStatus, updatedAt: new Date(), ...extra }).where(inArray(s.topics.id, ids));
    for (const id of ids) await history(ctx, id, `consolidation:${consolidationStatus}`);
  };
  switch (action) {
    case "keep_both":
      await setStatus(memberIds, "unique_candidate");
      break;
    case "requires_serp":
      await setStatus(memberIds, "requires_manual_serp_validation");
      break;
    case "merge": {
      const base = members.find((m) => m.id === opts.topicId) ?? members[0];
      const te = await ctx.db.select().from(s.topicEntities).where(inArray(s.topicEntities.topicId, memberIds));
      const tp = await ctx.db.select().from(s.topicPrompts).where(inArray(s.topicPrompts.topicId, memberIds));
      const tc = await ctx.db.select().from(s.topicContexts).where(inArray(s.topicContexts.topicId, memberIds));
      const ttp = await ctx.db.select().from(s.topicTargetPages).where(inArray(s.topicTargetPages.topicId, memberIds));
      const n = await nextCodeNumber(ctx.db, s.topics, s.topics.code, s.topics.projectId, projectId, "T");
      const narrow = opts.narrowTopic?.trim() || String(c.proposedTopic?.narrowTopic ?? base.narrowTopic);
      const isGeneric = members.some((m) => m.topicType === "generic") && c.kind !== "geographic_duplicate" ? "generic" : base.topicType;
      const [nt] = await ctx.db
        .insert(s.topics)
        .values({
          ...base,
          id: undefined,
          code: code("T", n, 4),
          topicType: isGeneric,
          broadTopic: opts.broadTopic?.trim() || base.broadTopic,
          mediumTopic: opts.mediumTopic?.trim() || String(c.proposedTopic?.mediumTopic ?? base.mediumTopic),
          narrowTopic: narrow,
          signature: topicSignature(base.primaryEntityId, narrow, isGeneric) + `|merged:${clusterId}`,
          consolidationStatus: "consolidated",
          reviewStatus: "candidate",
          lineage: [...new Set([...memberIds, ...members.flatMap((m) => m.lineage)])],
          mergedIntoId: null,
          parentTopicId: null,
          sectionOfTopicId: null,
          source: "consolidation",
          reason: `Consolidated from ${members.map((m) => m.code).join(", ")}. ${base.reason}`,
          version: 1,
          createdAt: undefined,
          updatedAt: undefined,
        })
        .returning();
      resultTopicId = nt.id;
      const seenE = new Set<string>();
      for (const e of te) {
        if (seenE.has(e.clientEntityId)) continue;
        seenE.add(e.clientEntityId);
        await ctx.db.insert(s.topicEntities).values({ topicId: nt.id, clientEntityId: e.clientEntityId, role: e.clientEntityId === base.primaryEntityId ? "primary" : "supporting" }).onConflictDoNothing();
      }
      for (const p of tp) await ctx.db.insert(s.topicPrompts).values({ topicId: nt.id, promptId: p.promptId, placement: p.placement, suggestedDestination: p.suggestedDestination }).onConflictDoNothing();
      for (const x of tc) await ctx.db.insert(s.topicContexts).values({ topicId: nt.id, contextInstanceId: x.contextInstanceId }).onConflictDoNothing();
      for (const x of ttp) await ctx.db.insert(s.topicTargetPages).values({ topicId: nt.id, url: x.url, context: x.context, anchorConcept: x.anchorConcept, isPrimary: x.isPrimary }).onConflictDoNothing();
      await setStatus(memberIds, "merged_into", { mergedIntoId: nt.id });
      await history(ctx, nt.id, "created_by_merge");
      break;
    }
    case "make_child": {
      if (!opts.parentId || !opts.childId || !memberIds.includes(opts.parentId) || !memberIds.includes(opts.childId) || opts.parentId === opts.childId) throw badRequest("Choose a parent and a child from this group.");
      await setStatus([opts.parentId], "parent_topic");
      await setStatus([opts.childId], "child_topic", { parentTopicId: opts.parentId });
      break;
    }
    case "mark_section": {
      if (!opts.parentId || !opts.childId || !memberIds.includes(opts.parentId) || !memberIds.includes(opts.childId) || opts.parentId === opts.childId) throw badRequest("Choose the main topic and the topic that becomes a section.");
      await setStatus([opts.parentId], "parent_topic");
      await setStatus([opts.childId], "possible_section", { sectionOfTopicId: opts.parentId });
      break;
    }
    case "reject_member": {
      if (!opts.topicId || !memberIds.includes(opts.topicId)) throw badRequest("Choose the topic to reject.");
      await ctx.db.update(s.topics).set({ reviewStatus: "rejected", updatedAt: new Date() }).where(eq(s.topics.id, opts.topicId));
      await history(ctx, opts.topicId, "rejected_in_consolidation");
      await setStatus(memberIds.filter((x) => x !== opts.topicId), "unique_candidate");
      break;
    }
    case "reopen":
      await ctx.db.update(s.topicClusters).set({ status: "pending", resolution: "", resolvedAt: null }).where(eq(s.topicClusters.id, clusterId));
      return { resultTopicId: null };
  }
  await ctx.db
    .update(s.topicClusters)
    .set({ status: "resolved", resolution: action, resultTopicId, resolvedAt: new Date(), resolvedBy: ctx.userId })
    .where(eq(s.topicClusters.id, clusterId));
  await audit(ctx, `consolidation.${action}`, "topic_cluster", clusterId, { members: members.map((m) => m.code), resultTopicId }, { projectId });
  return { resultTopicId };
}

/** Accepts the plain words shown in the app ("Learning", "Comparing options", "Ready to buy") or the stored codes. */
function parseIntent(v: string): string {
  const x = v.trim().toLowerCase();
  if (/^learn|inform/.test(x)) return "informational";
  if (/compar|commercial|research|investig/.test(x)) return "commercial_investigation";
  if (/buy|transact|purchase/.test(x)) return "transactional";
  if (/brand|navig/.test(x)) return "navigational";
  if (/mix/.test(x)) return "mixed";
  return x.replace(/\s+/g, "_");
}

export async function importTopics(ctx: Ctx, projectId: string, rows: Array<{ rowNumber: number; data: Record<string, string> }>, meta: { filename: string; sheet: string; mapping: Record<string, string> }) {
  const { client } = await loadProject(ctx, projectId, true);
  const cmap = await entityCodeMap(ctx.db, client.id);
  const rejected: Array<{ row: number; reason: string; data: Record<string, unknown> }> = [];
  let created = 0;
  for (const r of rows) {
    const d = r.data;
    const p = cmap.resolve(d.primary ?? "");
    const sup = splitList(d.supporting).map((x) => ({ ref: x, e: cmap.resolve(x) }));
    const missing = [...(p ? [] : [d.primary]), ...sup.filter((x) => !x.e).map((x) => x.ref)];
    if (missing.length) {
      rejected.push({ row: r.rowNumber, reason: `Unknown entities: ${missing.join(", ")}`, data: d });
      continue;
    }
    try {
      const res = await createTopic(ctx, projectId, {
        primaryEntityId: p!.id,
        supportingEntityIds: sup.map((x) => x.e!.id),
        topicType: /context|specific|local/i.test(d.topicType ?? "") ? "context_specific" : "generic",
        attribute: d.attribute,
        // only "Topic" is asked for; the grouping levels default to the entity and the topic itself
        broadTopic: d.broad?.trim() || p!.name,
        mediumTopic: d.medium?.trim() || d.narrow,
        narrowTopic: d.narrow,
        searchIntent: parseIntent(d.intent ?? ""),
        buyerStage: d.stage,
        contentGenre: d.genre,
        targetUrl: d.targetUrl,
        source: "import",
      });
      if (res.id) created++;
      else rejected.push({ row: r.rowNumber, reason: res.skipped ?? "Duplicate", data: d });
    } catch (e) {
      rejected.push({ row: r.rowNumber, reason: (e as Error).message, data: d });
    }
  }
  await ctx.db.insert(s.importHistory).values({
    workspaceId: ctx.workspaceId,
    projectId,
    kind: "topics",
    filename: meta.filename,
    sheet: meta.sheet,
    columnMapping: meta.mapping,
    totalRows: rows.length,
    acceptedRows: created,
    rejectedRows: rejected.length,
    rejected,
    createdBy: ctx.userId,
  });
  return { created, rejected };
}

export { or };
