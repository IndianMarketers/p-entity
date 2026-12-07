/**
 * Single authenticated action endpoint (POST /api/rpc). Every action declares a Zod input schema;
 * authorisation (workspace / client / project) happens inside the services via loadClient/loadProject.
 */
import { z } from "zod";
import type { Ctx } from "./access";
import { requireAdmin, requireWrite, audit } from "./access";
import * as clients from "./services/clients";
import * as libs from "./services/libraries";
import * as ents from "./services/entities";
import * as wt from "./services/weighting";
import * as pr from "./services/prompts";
import * as cx from "./services/context";
import * as rel from "./services/relationships";
import * as tp from "./services/topics";
import * as st from "./services/settings";
import * as jobs from "./jobs";
import { checkConnectivity, generateEmbeddings } from "@/lib/ai/providers";
import { badRequest } from "./errors";
import * as s from "@/db/schema";
import { eq, and, notInArray, isNull } from "drizzle-orm";
import { hashPassword } from "@/lib/auth/password";

const id = z.string().min(1).max(64);
const ids = z.array(id).max(5000);
const rows = z.array(z.object({ rowNumber: z.number().int(), data: z.record(z.string(), z.string()) })).max(20000);
const meta = z.object({ filename: z.string().max(300).default(""), sheet: z.string().max(100).default(""), mapping: z.record(z.string(), z.string()).default({}) });
const OPS = [
  "business_context",
  "entity_families",
  "entity_library",
  "client_entities",
  "attribute_generation",
  "entity_dedup",
  "decision_variables",
  "variable_mapping",
  "prompt_mapping",
  "new_entity_refine",
  "context_candidates",
  "context_applicability",
  "relationship_generation",
  "topic_generation",
  "prompt_topic_association",
  "topic_consolidation",
  "topic_duplicates",
  "topic_quality",
  "intent_routing",
] as const;
const jobInput = z.object({
  operation: z.enum(OPS),
  clientId: id.nullish(),
  projectId: id.nullish(),
  mode: z.enum(["full", "missing_only", "selected", "retry_failed", "regenerate_selected"]).optional(),
  recordIds: ids.optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  confirmed: z.boolean().optional(),
});

type Action = { schema: z.ZodType; run: (ctx: Ctx, input: never) => Promise<unknown> };
const a = <S extends z.ZodType>(schema: S, run: (ctx: Ctx, input: z.infer<S>) => Promise<unknown>): Action => ({ schema, run: run as Action["run"] });

export const ACTIONS: Record<string, Action> = {
  /* clients & projects */
  "client.create": a(clients.clientInput, (c, i) => clients.createClient(c, i)),
  "client.update": a(z.object({ clientId: id, data: clients.clientInput.partial() }), (c, i) => clients.updateClient(c, i.clientId, i.data)),
  "client.addDocument": a(z.object({ clientId: id, filename: z.string().max(300), text: z.string().max(500000), kind: z.string().optional() }), (c, i) =>
    clients.addClientDocument(c, i.clientId, { filename: i.filename, text: i.text, kind: i.kind }),
  ),
  "client.deleteDocument": a(z.object({ clientId: id, docId: id }), (c, i) => clients.deleteClientDocument(c, i.clientId, i.docId)),
  "client.extractWebsite": a(z.object({ clientId: id, url: z.string().url() }), (c, i) => clients.extractWebsite(c, i.clientId, i.url)),
  "profile.save": a(z.object({ clientId: id, data: z.record(z.string(), z.unknown()) }), (c, i) => clients.saveProfileDraft(c, i.clientId, i.data, "manual")),
  "profile.approve": a(z.object({ clientId: id, profileId: id }), (c, i) => clients.approveProfile(c, i.clientId, i.profileId)),
  "project.create": a(z.object({ clientId: id, data: clients.projectInput }), (c, i) => clients.createProject(c, i.clientId, i.data)),
  "project.update": a(z.object({ projectId: id, data: clients.projectInput.partial() }), (c, i) => clients.updateProject(c, i.projectId, i.data)),
  "project.stageFlag": a(z.object({ projectId: id, stage: z.string(), skipped: z.boolean().optional(), outdated: z.boolean().optional(), note: z.string().optional() }), (c, i) =>
    clients.setStageFlag(c, i.projectId, i.stage, { skipped: i.skipped, outdated: i.outdated, note: i.note }),
  ),
  "project.addTargetPage": a(z.object({ projectId: id, url: z.string().url(), label: z.string().optional(), pageType: z.string().optional(), isPrimary: z.boolean().optional() }), (c, i) =>
    clients.addTargetPage(c, i.projectId, i),
  ),
  "project.removeTargetPage": a(z.object({ projectId: id, pageId: id }), (c, i) => clients.removeTargetPage(c, i.projectId, i.pageId)),

  /* industry libraries */
  "industry.upsert": a(
    z.object({ id: id.optional(), name: z.string().min(1).max(120), description: z.string().optional(), journeyStages: z.array(z.string()).optional(), contentGenres: z.array(z.string()).optional(), restrictions: z.string().optional() }),
    (c, i) => libs.upsertIndustry(c, i),
  ),
  "library.create": a(z.object({ industryId: id, name: z.string().min(1).max(160), description: z.string().optional() }), (c, i) => libs.createLibrary(c, i)),
  "library.addEntities": a(
    z.object({
      versionId: id,
      items: z.array(z.object({ name: z.string().min(1), family: z.string().optional(), definition: z.string().optional(), attributes: z.array(z.string()).optional(), aliases: z.array(z.string()).optional(), level: z.string().optional(), role: z.string().optional(), isAudienceConcept: z.boolean().optional() })).max(2000),
    }),
    (c, i) => libs.addMasterEntities(c, i.versionId, i.items),
  ),
  "library.updateEntity": a(
    z.object({ entityId: id, patch: z.object({ name: z.string().optional(), family: z.string().optional(), definition: z.string().optional(), attributes: z.array(z.string()).optional(), aliases: z.array(z.string()).optional(), level: z.string().optional(), role: z.string().optional(), applicability: z.string().optional(), isAudienceConcept: z.boolean().optional() }) }),
    (c, i) => libs.updateMasterEntity(c, i.entityId, i.patch),
  ),
  "library.deleteDraftEntities": a(z.object({ versionId: id, entityIds: ids }), (c, i) => libs.deleteDraftMasterEntities(c, i.versionId, i.entityIds)),
  "library.addFamily": a(z.object({ versionId: id, name: z.string().min(1), description: z.string().optional() }), async (c, i) => {
    await libs.requireDraft(c, i.versionId);
    return libs.getOrCreateFamily(c, i.versionId, i.name, i.description);
  }),
  "library.publish": a(z.object({ versionId: id }), (c, i) => libs.publishVersion(c, i.versionId)),
  "library.newDraft": a(z.object({ versionId: id }), (c, i) => libs.newDraftFrom(c, i.versionId)),
  "library.import": a(z.object({ versionId: id, rows, meta }), (c, i) => libs.importMasterEntities(c, i.versionId, i.rows, i.meta)),

  /* client entity set */
  "entities.derive": a(z.object({ clientId: id, versionId: id }), (c, i) => ents.deriveFromMaster(c, i.clientId, i.versionId)),
  "entities.setStatus": a(z.object({ clientId: id, ids, action: z.enum(["approve", "exclude", "restore", "reset_pending"]), reason: z.string().max(2000).default("") }), (c, i) =>
    ents.setEntityStatus(c, i.clientId, i.ids, i.action, i.reason),
  ),
  "entities.edit": a(
    z.object({
      clientId: id,
      entityId: id,
      reason: z.string().default(""),
      patch: z.object({
        name: z.string().optional(),
        definition: z.string().optional(),
        familyName: z.string().optional(),
        level: z.string().optional(),
        role: z.string().optional(),
        applicabilityType: z.string().optional(),
        isAudienceConcept: z.boolean().optional(),
        criticality: z.string().optional(),
        attributes: z.array(z.string()).optional(),
        aliases: z.array(z.string()).optional(),
        parentCode: z.string().optional(),
      }),
    }),
    (c, i) => ents.editEntity(c, i.clientId, i.entityId, i.patch, i.reason),
  ),
  "entities.add": a(
    z.object({ clientId: id, name: z.string().min(1), familyName: z.string().optional(), definition: z.string().optional(), attributes: z.array(z.string()).optional(), aliases: z.array(z.string()).optional(), isAudienceConcept: z.boolean().optional() }),
    (c, i) => ents.addClientEntity(c, i.clientId, { ...i, source: "manual" }),
  ),
  "entities.merge": a(z.object({ clientId: id, keepId: id, mergeIds: ids, reason: z.string().min(1) }), (c, i) => ents.mergeEntities(c, i.clientId, i.keepId, i.mergeIds, i.reason)),
  "entities.approveSet": a(z.object({ clientId: id }), (c, i) => ents.approveEntitySet(c, i.clientId)),
  "entities.history": a(z.object({ clientId: id, entityId: id }), (c, i) => ents.entityHistory(c, i.clientId, i.entityId)),
  "entities.reviewAttribute": a(z.object({ clientId: id, attributeId: id, decision: z.enum(["approve", "reject"]) }), (c, i) => ents.reviewPendingAttribute(c, i.clientId, i.attributeId, i.decision)),
  "entities.resolveSuggestion": a(z.object({ clientId: id, suggestionId: id, decision: z.enum(["accept", "reject"]), keepId: id.optional() }), (c, i) =>
    ents.resolveSuggestion(c, i.clientId, i.suggestionId, i.decision, i.keepId),
  ),
  "entities.importApproved": a(z.object({ clientId: id, rows, meta }), (c, i) => ents.importApprovedEntities(c, i.clientId, i.rows, i.meta)),
  "entities.importExclusions": a(z.object({ clientId: id, rows, meta }), (c, i) => ents.importExclusions(c, i.clientId, i.rows, i.meta)),

  /* decision framework & weighting */
  "framework.createDraft": a(z.object({ clientId: id, fromVersionId: id.optional() }), (c, i) => wt.createDraftVersion(c, i.clientId, { fromVersionId: i.fromVersionId, source: i.fromVersionId ? "copy" : "manual" })),
  "framework.loadTemplate": a(z.object({ clientId: id, key: z.string() }), (c, i) => wt.loadTemplate(c, i.clientId, i.key)),
  "framework.upsertVariable": a(
    z.object({
      clientId: id,
      versionId: id,
      variable: z.object({
        id: id.optional(),
        code: z.string().min(1).max(10),
        name: z.string().min(1).max(160),
        weight: z.coerce.number(),
        definition: z.string().optional(),
        inclusionCriteria: z.string().optional(),
        exclusionCriteria: z.string().optional(),
        examples: z.string().optional(),
        weightReason: z.string().optional(),
      }),
    }),
    (c, i) => wt.upsertVariable(c, i.clientId, i.versionId, i.variable),
  ),
  "framework.deleteVariable": a(z.object({ clientId: id, versionId: id, variableId: id }), (c, i) => wt.deleteVariable(c, i.clientId, i.versionId, i.variableId)),
  "framework.deleteDraft": a(z.object({ clientId: id, versionId: id }), (c, i) => wt.deleteDraftVersion(c, i.clientId, i.versionId)),
  "framework.normalise": a(z.object({ clientId: id, versionId: id }), (c, i) => wt.normaliseDraft(c, i.clientId, i.versionId)),
  "framework.approve": a(z.object({ clientId: id, versionId: id }), (c, i) => wt.approveVersion(c, i.clientId, i.versionId)),
  "framework.import": a(z.object({ clientId: id, rows, meta: meta.extend({ markApproved: z.boolean().optional() }) }), (c, i) => wt.importVariables(c, i.clientId, i.rows, i.meta)),
  "weighting.carryOver": a(z.object({ clientId: id, fromVersionId: id, toVersionId: id }), (c, i) => wt.carryOverMappings(c, i.clientId, i.fromVersionId, i.toVersionId)),
  "weighting.set": a(
    z.object({ clientId: id, versionId: id, changes: z.array(z.object({ entityId: id, variableId: id, value: z.enum(["yes", "no", "unreviewed"]), reason: z.string().max(1000).optional() })).max(5000) }),
    (c, i) => wt.setMappings(c, i.clientId, i.versionId, i.changes),
  ),
  "weighting.confirm": a(z.object({ clientId: id, versionId: id, entityIds: ids }), (c, i) => wt.confirmMappings(c, i.clientId, i.versionId, i.entityIds)),
  "weighting.approve": a(z.object({ clientId: id, versionId: id, entityIds: ids }), (c, i) => wt.approveResults(c, i.clientId, i.versionId, i.entityIds)),
  "weighting.bands": a(z.object({ clientId: id, bands: z.array(z.object({ label: z.string(), minPct: z.coerce.number() })).max(10) }), (c, i) => wt.setPriorityBands(c, i.clientId, i.bands)),
  "weighting.import": a(
    z.object({ clientId: id, headers: z.array(z.string()), rows: z.array(z.object({ rowNumber: z.number(), data: z.record(z.string(), z.string()), raw: z.record(z.string(), z.string()) })).max(20000), meta }),
    (c, i) => wt.importWeightings(c, i.clientId, i.headers, i.rows, i.meta),
  ),

  /* prompts */
  "prompts.import": a(z.object({ projectId: id, rows, meta }), (c, i) => pr.importPrompts(c, i.projectId, i.rows, i.meta)),
  "prompts.add": a(
    z.object({ projectId: id, keyword: z.string().optional(), prompt: z.string().min(1).max(4000), location: z.string().optional(), promptType: z.string().optional(), notes: z.string().optional(), targetUrl: z.string().optional(), persona: z.string().optional() }),
    (c, i) => pr.addPrompt(c, i.projectId, i),
  ),
  "prompts.update": a(
    z.object({ projectId: id, promptId: id, patch: z.object({ keyword: z.string().optional(), location: z.string().optional(), promptType: z.string().optional(), notes: z.string().optional(), targetUrl: z.string().optional(), persona: z.string().optional() }) }),
    (c, i) => pr.updatePromptMeta(c, i.projectId, i.promptId, i.patch),
  ),
  "prompts.duplicates": a(z.object({ projectId: id, promptIds: ids, action: z.enum(["keep", "exclude", "reset"]) }), (c, i) => pr.resolveDuplicate(c, i.projectId, i.promptIds, i.action)),
  "prompts.redetect": a(z.object({ projectId: id, threshold: z.number().min(0.5).max(1).optional() }), async (c, i) => {
    const { loadProject } = await import("./access");
    await loadProject(c, i.projectId, true);
    return pr.detectDuplicates(c, i.projectId, i.threshold);
  }),
  "prompts.setEntities": a(z.object({ projectId: id, promptId: id, entityIds: ids, status: z.enum(["mapped", "requires_previous_context", "ambiguous", "no_relevant_entity", "unmapped"]).optional() }), (c, i) =>
    pr.setPromptEntities(c, i.projectId, i.promptId, i.entityIds, i.status),
  ),
  "prompts.markReviewed": a(z.object({ projectId: id, promptIds: ids }), (c, i) => pr.markPromptsReviewed(c, i.projectId, i.promptIds)),
  "dictionary.upsert": a(z.object({ clientId: id, term: z.string().min(1).max(120), treatment: z.enum(["exclude", "project_name", "map_to_entity"]), mappedClientEntityId: id.nullish(), note: z.string().optional() }), (c, i) =>
    pr.upsertDisambiguation(c, i.clientId, i),
  ),
  "dictionary.delete": a(z.object({ clientId: id, id }), (c, i) => pr.deleteDisambiguation(c, i.clientId, i.id)),
  "candidates.resolve": a(
    z.object({
      clientId: id,
      candidateId: id,
      action: z.enum(["approve_entity", "map_existing", "approve_attribute", "contextual_instance", "reject", "reopen"]),
      targetEntityId: id.optional(),
      name: z.string().optional(),
      definition: z.string().optional(),
      familyName: z.string().optional(),
      attributes: z.array(z.string()).optional(),
      note: z.string().optional(),
      projectId: id.optional(),
    }),
    (c, i) => pr.resolveCandidate(c, i.clientId, i.candidateId, i.action, i),
  ),
  "candidates.edit": a(z.object({ clientId: id, candidateId: id, patch: z.object({ name: z.string().optional(), definition: z.string().optional(), familyName: z.string().optional(), attributes: z.array(z.string()).optional() }) }), (c, i) =>
    pr.editCandidate(c, i.clientId, i.candidateId, i.patch),
  ),
  "candidates.add": a(z.object({ clientId: id, projectId: id.optional(), name: z.string().min(1), definition: z.string().optional(), familyName: z.string().optional() }), async (c, i) => {
    const { loadClient } = await import("./access");
    await loadClient(c, i.clientId, true);
    return pr.upsertCandidate(c, i.clientId, i.projectId ?? null, { ...i, source: "manual" });
  }),
  "attributeCandidates.resolve": a(z.object({ clientId: id, id, decision: z.enum(["approve", "reject"]) }), (c, i) => pr.resolveAttributeCandidate(c, i.clientId, i.id, i.decision)),

  /* context */
  "context.upsertInstance": a(
    z.object({
      projectId: id,
      instance: z.object({
        id: id.optional(),
        clientEntityId: id.nullish(),
        contextType: z.string().optional(),
        name: z.string().min(1),
        attributes: z.array(z.string()).optional(),
        relationship: z.string().optional(),
        applicability: z.string().optional(),
        notes: z.string().optional(),
      }),
    }),
    (c, i) => cx.upsertInstance(c, i.projectId, i.instance),
  ),
  "context.reviewInstances": a(z.object({ projectId: id, ids, status: z.enum(["approved", "rejected", "pending"]) }), (c, i) => cx.setInstanceReview(c, i.projectId, i.ids, i.status)),
  "context.addSource": a(z.object({ projectId: id, url: z.string().url().optional(), title: z.string().optional(), text: z.string().max(200000).optional(), verified: z.boolean().optional() }), (c, i) =>
    cx.addSource(c, i.projectId, i),
  ),
  "context.extractSource": a(z.object({ projectId: id, url: z.string().url() }), (c, i) => cx.extractSource(c, i.projectId, i.url)),
  "context.verifySource": a(z.object({ projectId: id, sourceId: id, status: z.enum(["verified", "unverified", "disputed"]) }), (c, i) => cx.setSourceVerification(c, i.projectId, i.sourceId, i.status)),
  "context.linkSource": a(z.object({ projectId: id, instanceId: id, sourceId: id, excerpt: z.string().max(5000).default("") }), (c, i) => cx.linkSource(c, i.projectId, i.instanceId, i.sourceId, i.excerpt)),
  "context.setApplicability": a(
    z.object({ projectId: id, entries: z.array(z.object({ entityId: id, applicability: z.enum(["applicable", "conditional", "not_applicable", "requires_review"]), reason: z.string().optional() })).max(5000) }),
    (c, i) => cx.setApplicability(c, i.projectId, i.entries),
  ),
  "context.confirmApplicability": a(z.object({ projectId: id, entityIds: ids }), (c, i) => cx.confirmApplicability(c, i.projectId, i.entityIds)),
  "context.approve": a(z.object({ projectId: id }), (c, i) => cx.approveContextLayer(c, i.projectId)),
  "context.import": a(z.object({ projectId: id, rows, meta }), (c, i) => cx.importContext(c, i.projectId, i.rows, i.meta)),

  /* relationships */
  "relationships.create": a(
    z.object({
      projectId: id,
      primaryEntityId: id,
      supportingEntityIds: ids,
      attribute: z.string().optional(),
      relationshipType: z.string().optional(),
      customType: z.string().optional(),
      description: z.string().optional(),
      contextLabel: z.string().optional(),
      contextInstanceIds: ids.optional(),
      promptIds: ids.optional(),
    }),
    (c, i) => rel.createRelationship(c, i.projectId, { ...i, source: "manual" }),
  ),
  "relationships.update": a(
    z.object({
      projectId: id,
      id,
      patch: z.object({
        supportingEntityIds: ids.optional(),
        attribute: z.string().optional(),
        relationshipType: z.string().optional(),
        customType: z.string().optional(),
        description: z.string().optional(),
        contextLabel: z.string().optional(),
        contextInstanceIds: ids.optional(),
        promptIds: ids.optional(),
      }),
    }),
    (c, i) => rel.updateRelationship(c, i.projectId, i.id, i.patch),
  ),
  "relationships.review": a(z.object({ projectId: id, ids, status: z.enum(["approved", "rejected", "pending"]) }), (c, i) => rel.setRelationshipReview(c, i.projectId, i.ids, i.status)),
  "relationships.approveLayer": a(z.object({ projectId: id }), (c, i) => rel.approveRelationshipLayer(c, i.projectId)),
  "relationships.import": a(z.object({ projectId: id, rows, meta }), (c, i) => rel.importRelationships(c, i.projectId, i.rows, i.meta)),

  /* topics */
  "topics.create": a(
    z.object({
      projectId: id,
      topic: z.object({
        primaryEntityId: id,
        supportingEntityIds: ids.optional(),
        contextInstanceIds: ids.optional(),
        topicType: z.enum(["generic", "context_specific"]),
        attribute: z.string().optional(),
        broadTopic: z.string().min(1),
        mediumTopic: z.string().min(1),
        narrowTopic: z.string().min(1),
        searchIntent: z.string().optional(),
        buyerStage: z.string().optional(),
        contentGenre: z.string().optional(),
        topicDepth: z.string().optional(),
        contentRole: z.string().optional(),
        anchorConcept: z.string().optional(),
        reason: z.string().optional(),
        targetUrl: z.string().optional(),
        relationshipId: id.nullish(),
      }),
    }),
    (c, i) => tp.createTopic(c, i.projectId, { ...i.topic, source: "manual" }),
  ),
  "topics.update": a(z.object({ projectId: id, id, patch: z.record(z.string(), z.unknown()) }), (c, i) => tp.updateTopic(c, i.projectId, i.id, i.patch as never)),
  "topics.review": a(z.object({ projectId: id, ids, status: z.enum(["candidate", "approved_for_export", "rejected", "needs_review"]) }), (c, i) => tp.setTopicReview(c, i.projectId, i.ids, i.status)),
  "topics.restore": a(z.object({ projectId: id, id }), (c, i) => tp.restoreTopic(c, i.projectId, i.id)),
  "topics.history": a(z.object({ projectId: id, id }), (c, i) => tp.topicHistory(c, i.projectId, i.id)),
  "topics.setPrompts": a(z.object({ projectId: id, id, links: z.array(z.object({ promptId: id, placement: z.string(), suggestedDestination: z.string().optional() })).max(500) }), (c, i) =>
    tp.setTopicPrompts(c, i.projectId, i.id, i.links),
  ),
  "topics.setTargets": a(z.object({ projectId: id, id, pages: z.array(z.object({ url: z.string().url(), context: z.string().optional(), anchorConcept: z.string().optional(), isPrimary: z.boolean().optional() })).max(1000) }), (c, i) =>
    tp.setTopicTargets(c, i.projectId, i.id, i.pages),
  ),
  "topics.supersede": a(z.object({ projectId: id, familyName: z.string().optional(), contextInstanceId: id.optional(), topicIds: ids.optional() }), (c, i) => tp.supersedeCandidates(c, i.projectId, i)),
  "topics.import": a(z.object({ projectId: id, rows, meta }), (c, i) => tp.importTopics(c, i.projectId, i.rows, i.meta)),
  "consolidation.compute": a(z.object({ projectId: id, useEmbeddings: z.boolean().optional() }), async (c, i) => {
    const { settings, status, config } = await st.aiStatus(c.db, c.workspaceId);
    let embeddings: Map<string, number[]> | undefined;
    let note = "";
    if ((i.useEmbeddings ?? settings.useEmbeddings) && status.configured && status.supportsEmbeddings) {
      const ts = (await c.db.select().from(s.topics).where(and(eq(s.topics.projectId, i.projectId), notInArray(s.topics.reviewStatus, tp.ACTIVE_EXCLUDED), isNull(s.topics.mergedIntoId)))) ?? [];
      try {
        embeddings = new Map();
        for (let k = 0; k < ts.length; k += 96) {
          const part = ts.slice(k, k + 96);
          const vecs = await generateEmbeddings(config, part.map((t) => `${t.broadTopic} | ${t.mediumTopic} | ${t.narrowTopic}`));
          part.forEach((t, j) => embeddings!.set(t.id, vecs[j]));
        }
        await c.db.insert(s.aiUsageLogs).values({ workspaceId: c.workspaceId, operation: "embeddings", provider: config.provider, model: status.embeddingModel ?? "", success: true });
      } catch (e) {
        embeddings = undefined;
        note = `Embeddings unavailable (${(e as Error).message}); used lexical + entity-overlap fallback.`;
        await c.db.insert(s.aiUsageLogs).values({ workspaceId: c.workspaceId, operation: "embeddings", provider: config.provider, model: status.embeddingModel ?? "", success: false, error: (e as Error).message.slice(0, 500) });
      }
    }
    const r = await tp.computeClusters(c, i.projectId, { threshold: settings.consolidationThreshold, embeddingThreshold: settings.embeddingThreshold, embeddings });
    return { ...r, note };
  }),
  "consolidation.resolve": a(
    z.object({
      projectId: id,
      clusterId: id,
      action: z.enum(["keep_both", "merge", "make_child", "mark_section", "reject_member", "requires_serp", "reopen"]),
      parentId: id.optional(),
      childId: id.optional(),
      topicId: id.optional(),
      narrowTopic: z.string().optional(),
      mediumTopic: z.string().optional(),
      broadTopic: z.string().optional(),
    }),
    (c, i) => tp.resolveCluster(c, i.projectId, i.clusterId, i.action, i),
  ),

  /* AI jobs */
  "jobs.create": a(jobInput, (c, i) => jobs.createJob(c, i)),
  "jobs.cancel": a(z.object({ jobId: id }), (c, i) => jobs.cancelJob(c, i.jobId)),
  "jobs.retry": a(z.object({ jobId: id }), (c, i) => jobs.retryJob(c, i.jobId)),
  "jobs.get": a(z.object({ jobId: id }), (c, i) => jobs.getJob(c, i.jobId)),
  "jobs.list": a(z.object({ projectId: id.optional(), clientId: id.optional() }), (c, i) => jobs.listJobs(c, i)),
  "ai.manualPrompt": a(jobInput.extend({ skipRecordIds: z.array(z.string().max(300)).max(20000).optional() }), (c, i) => jobs.manualPrompt(c, i)),
  "ai.manualApply": a(jobInput.extend({ responseText: z.string().min(2).max(2_000_000), recordIds: ids, params: z.record(z.string(), z.unknown()).optional() }), (c, i) => jobs.manualApply(c, i)),

  /* settings */
  "settings.saveAi": a(st.aiSettingsSchema.partial(), (c, i) => st.saveAiSettings(c, i)),
  "settings.testAi": a(z.object({}), async (c) => {
    requireAdmin(c);
    const { config } = await st.aiStatus(c.db, c.workspaceId);
    return checkConnectivity(config);
  }),
  "users.add": a(z.object({ email: z.string().email(), name: z.string().default(""), password: z.string().min(10).optional(), role: z.enum(["admin", "editor", "viewer", "restricted"]) }), async (c, i) => {
    requireAdmin(c);
    const email = i.email.trim().toLowerCase();
    let [u] = await c.db.select().from(s.users).where(eq(s.users.email, email)).limit(1);
    if (!u) {
      if ((process.env.AUTH_MODE ?? "local") === "local" && !i.password) throw badRequest("A password (min 10 characters) is required in local auth mode.");
      [u] = await c.db.insert(s.users).values({ email, name: i.name, passwordHash: i.password ? await hashPassword(i.password) : null }).returning();
    }
    await c.db.insert(s.workspaceMembers).values({ workspaceId: c.workspaceId, userId: u.id, role: i.role }).onConflictDoUpdate({ target: [s.workspaceMembers.workspaceId, s.workspaceMembers.userId], set: { role: i.role } });
    await audit(c, "users.add", "user", u.id, { email, role: i.role });
    return u.id;
  }),
  "users.setRole": a(z.object({ userId: id, role: z.enum(["admin", "editor", "viewer", "restricted"]) }), async (c, i) => {
    requireAdmin(c);
    if (i.userId === c.userId) throw badRequest("You cannot change your own role.");
    await c.db.update(s.workspaceMembers).set({ role: i.role }).where(and(eq(s.workspaceMembers.workspaceId, c.workspaceId), eq(s.workspaceMembers.userId, i.userId)));
    await audit(c, "users.role", "user", i.userId, { role: i.role });
  }),
  "users.clientAccess": a(z.object({ userId: id, clientId: id, grant: z.boolean(), role: z.enum(["editor", "viewer"]).default("editor") }), async (c, i) => {
    requireAdmin(c);
    const { loadClient } = await import("./access");
    await loadClient(c, i.clientId);
    if (i.grant) await c.db.insert(s.clientAccess).values({ clientId: i.clientId, userId: i.userId, role: i.role }).onConflictDoUpdate({ target: [s.clientAccess.clientId, s.clientAccess.userId], set: { role: i.role } });
    else await c.db.delete(s.clientAccess).where(and(eq(s.clientAccess.clientId, i.clientId), eq(s.clientAccess.userId, i.userId)));
    await audit(c, "users.client_access", "user", i.userId, { clientId: i.clientId, grant: i.grant });
  }),
};

export async function runAction(ctx: Ctx, name: string, input: unknown) {
  const action = ACTIONS[name];
  if (!action) throw badRequest(`Unknown action "${name}".`);
  const parsed = action.schema.safeParse(input ?? {});
  if (!parsed.success) throw badRequest("Invalid input: " + parsed.error.issues.slice(0, 6).map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "), parsed.error.issues);
  if (ctx.role === "viewer" && !name.endsWith(".get") && !name.endsWith(".list") && !name.endsWith(".history") && name !== "ai.manualPrompt") requireWrite(ctx);
  return action.run(ctx, parsed.data as never);
}
