import { and, eq, inArray } from "drizzle-orm";
import * as s from "@/db/schema";
import { audit, loadProject, type Ctx } from "../access";
import { badRequest, notFound } from "../errors";
import { code, currentFramework, entityCodeMap, nextCodeNumber } from "./common";
import { RELATIONSHIP_TYPES } from "@/lib/ai/operations";
import { normalizeName, splitList } from "@/lib/text";

export function relationshipSignature(primaryId: string, supportingIds: string[], attribute: string, type: string) {
  return [primaryId, [...new Set(supportingIds)].sort().join("+"), normalizeName(attribute), type].join("|");
}

export interface RelationshipInput {
  primaryEntityId: string;
  supportingEntityIds: string[];
  attribute?: string;
  relationshipType?: string;
  customType?: string;
  description?: string;
  contextLabel?: string;
  contextInstanceIds?: string[];
  promptIds?: string[];
  source?: string;
  reviewStatus?: string;
}

/** Validates IDs (approved entities of this client, project contexts/prompts) and inserts; duplicates by signature are merged. */
export async function createRelationship(ctx: Ctx, projectId: string, input: RelationshipInput) {
  const { client } = await loadProject(ctx, projectId, true);
  const supporting = [...new Set(input.supportingEntityIds.filter((x) => x !== input.primaryEntityId))];
  const allIds = [input.primaryEntityId, ...supporting];
  const ents = await ctx.db.select().from(s.clientEntities).where(and(eq(s.clientEntities.clientId, client.id), inArray(s.clientEntities.id, allIds)));
  if (ents.length !== allIds.length) throw badRequest("Relationship references an unknown entity.");
  const notApproved = ents.filter((e) => e.status !== "approved");
  if (notApproved.length) throw badRequest(`Entities must be approved: ${notApproved.map((e) => e.code).join(", ")}`);
  const type = RELATIONSHIP_TYPES.includes(input.relationshipType as (typeof RELATIONSHIP_TYPES)[number]) ? input.relationshipType! : "associated_with";
  const sig = relationshipSignature(input.primaryEntityId, supporting, input.attribute ?? "", type);
  const [existing] = await ctx.db.select().from(s.entityRelationships).where(and(eq(s.entityRelationships.projectId, projectId), eq(s.entityRelationships.signature, sig))).limit(1);
  let id: string;
  if (existing) {
    id = existing.id;
  } else {
    const n = await nextCodeNumber(ctx.db, s.entityRelationships, s.entityRelationships.code, s.entityRelationships.projectId, projectId, "R");
    const [row] = await ctx.db
      .insert(s.entityRelationships)
      .values({
        projectId,
        code: code("R", n, 4),
        primaryEntityId: input.primaryEntityId,
        attribute: input.attribute ?? "",
        relationshipType: type,
        customType: input.customType ?? "",
        description: input.description ?? "",
        contextLabel: input.contextLabel ?? "",
        source: input.source ?? "manual",
        signature: sig,
        reviewStatus: input.reviewStatus ?? (input.source === "manual" ? "approved" : "pending"),
      })
      .returning();
    id = row.id;
    await ctx.db.insert(s.relationshipEntities).values({ relationshipId: id, clientEntityId: input.primaryEntityId, role: "primary" });
    for (const e of supporting) await ctx.db.insert(s.relationshipEntities).values({ relationshipId: id, clientEntityId: e, role: "supporting" }).onConflictDoNothing();
  }
  if (input.contextInstanceIds?.length) {
    const ctxRows = await ctx.db.select().from(s.contextInstances).where(and(eq(s.contextInstances.projectId, projectId), inArray(s.contextInstances.id, input.contextInstanceIds)));
    for (const c of ctxRows) await ctx.db.insert(s.relationshipContexts).values({ relationshipId: id, contextInstanceId: c.id }).onConflictDoNothing();
  }
  if (input.promptIds?.length) {
    const pr = await ctx.db.select({ id: s.prompts.id }).from(s.prompts).where(and(eq(s.prompts.projectId, projectId), inArray(s.prompts.id, input.promptIds)));
    for (const p of pr) await ctx.db.insert(s.relationshipPrompts).values({ relationshipId: id, promptId: p.id }).onConflictDoNothing();
  }
  if (!existing) {
    await ctx.db.update(s.projects).set({ relationshipsApprovedAt: null }).where(eq(s.projects.id, projectId));
    await audit(ctx, "relationship.create", "entity_relationship", id, { source: input.source }, { projectId });
  }
  return { id, duplicate: !!existing };
}

export async function updateRelationship(ctx: Ctx, projectId: string, id: string, patch: Partial<RelationshipInput>) {
  const { client } = await loadProject(ctx, projectId, true);
  const [r] = await ctx.db.select().from(s.entityRelationships).where(and(eq(s.entityRelationships.id, id), eq(s.entityRelationships.projectId, projectId))).limit(1);
  if (!r) throw notFound("Relationship");
  const set: Partial<typeof s.entityRelationships.$inferInsert> = { updatedAt: new Date() };
  if (patch.attribute !== undefined) set.attribute = patch.attribute;
  if (patch.relationshipType !== undefined) set.relationshipType = RELATIONSHIP_TYPES.includes(patch.relationshipType as never) ? patch.relationshipType : r.relationshipType;
  if (patch.customType !== undefined) set.customType = patch.customType;
  if (patch.description !== undefined) set.description = patch.description;
  if (patch.contextLabel !== undefined) set.contextLabel = patch.contextLabel;
  if (patch.supportingEntityIds) {
    const sup = [...new Set(patch.supportingEntityIds.filter((x) => x !== r.primaryEntityId))];
    const ents = sup.length ? await ctx.db.select().from(s.clientEntities).where(and(eq(s.clientEntities.clientId, client.id), inArray(s.clientEntities.id, sup))) : [];
    if (ents.length !== sup.length || ents.some((e) => e.status !== "approved")) throw badRequest("Supporting entities must be approved entities of this client.");
    await ctx.db.delete(s.relationshipEntities).where(and(eq(s.relationshipEntities.relationshipId, id), eq(s.relationshipEntities.role, "supporting")));
    for (const e of sup) await ctx.db.insert(s.relationshipEntities).values({ relationshipId: id, clientEntityId: e, role: "supporting" });
  }
  const supNow = (await ctx.db.select().from(s.relationshipEntities).where(and(eq(s.relationshipEntities.relationshipId, id), eq(s.relationshipEntities.role, "supporting")))).map((x) => x.clientEntityId);
  set.signature = relationshipSignature(r.primaryEntityId, supNow, set.attribute ?? r.attribute, set.relationshipType ?? r.relationshipType);
  try {
    await ctx.db.update(s.entityRelationships).set(set).where(eq(s.entityRelationships.id, id));
  } catch {
    throw badRequest("An identical relationship already exists.");
  }
  if (patch.contextInstanceIds) {
    await ctx.db.delete(s.relationshipContexts).where(eq(s.relationshipContexts.relationshipId, id));
    for (const c of patch.contextInstanceIds) await ctx.db.insert(s.relationshipContexts).values({ relationshipId: id, contextInstanceId: c }).onConflictDoNothing();
  }
  if (patch.promptIds) {
    await ctx.db.delete(s.relationshipPrompts).where(eq(s.relationshipPrompts.relationshipId, id));
    for (const p of patch.promptIds) await ctx.db.insert(s.relationshipPrompts).values({ relationshipId: id, promptId: p }).onConflictDoNothing();
  }
  if (r.reviewStatus === "approved") {
    await ctx.db.update(s.topics).set({ isOutdated: true }).where(and(eq(s.topics.relationshipId, id)));
  }
}

export async function setRelationshipReview(ctx: Ctx, projectId: string, ids: string[], status: "approved" | "rejected" | "pending") {
  await loadProject(ctx, projectId, true);
  if (!ids.length) return;
  await ctx.db.update(s.entityRelationships).set({ reviewStatus: status, updatedAt: new Date() }).where(and(eq(s.entityRelationships.projectId, projectId), inArray(s.entityRelationships.id, ids)));
  if (status !== "approved") await ctx.db.update(s.projects).set({ relationshipsApprovedAt: null }).where(eq(s.projects.id, projectId));
  await audit(ctx, `relationship.${status}`, "entity_relationship", ids.join(","), { count: ids.length }, { projectId });
}

export async function approveRelationshipLayer(ctx: Ctx, projectId: string) {
  await loadProject(ctx, projectId, true);
  const rels = await ctx.db.select().from(s.entityRelationships).where(eq(s.entityRelationships.projectId, projectId));
  if (!rels.some((r) => r.reviewStatus === "approved")) throw badRequest("Approve at least one relationship first.");
  const pending = rels.filter((r) => r.reviewStatus === "pending").length;
  if (pending) throw badRequest(`${pending} relationships are still pending review.`);
  await ctx.db.update(s.projects).set({ relationshipsApprovedAt: new Date() }).where(eq(s.projects.id, projectId));
  await audit(ctx, "relationship.layer_approved", "project", projectId, {}, { projectId });
}

export async function listRelationships(ctx: Ctx, projectId: string) {
  const { client } = await loadProject(ctx, projectId);
  const rels = await ctx.db.select().from(s.entityRelationships).where(eq(s.entityRelationships.projectId, projectId)).orderBy(s.entityRelationships.code);
  const ids = rels.map((r) => r.id);
  const re = ids.length ? await ctx.db.select().from(s.relationshipEntities).where(inArray(s.relationshipEntities.relationshipId, ids)) : [];
  const rp = ids.length
    ? await ctx.db
        .select({ rid: s.relationshipPrompts.relationshipId, id: s.prompts.id, code: s.prompts.code, text: s.prompts.promptText })
        .from(s.relationshipPrompts)
        .innerJoin(s.prompts, eq(s.prompts.id, s.relationshipPrompts.promptId))
        .where(inArray(s.relationshipPrompts.relationshipId, ids))
    : [];
  const rc = ids.length
    ? await ctx.db
        .select({ rid: s.relationshipContexts.relationshipId, id: s.contextInstances.id, code: s.contextInstances.code, name: s.contextInstances.name })
        .from(s.relationshipContexts)
        .innerJoin(s.contextInstances, eq(s.contextInstances.id, s.relationshipContexts.contextInstanceId))
        .where(inArray(s.relationshipContexts.relationshipId, ids))
    : [];
  const ents = await ctx.db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, client.id));
  const entById = new Map(ents.map((e) => [e.id, e]));
  const fw = await currentFramework(ctx.db, client.id);
  const weights = fw.approved ? await ctx.db.select().from(s.entityWeightResults).where(eq(s.entityWeightResults.frameworkVersionId, fw.approved.id)) : [];
  const wById = new Map(weights.map((w) => [w.clientEntityId, Number(w.weightedCoverage)]));
  return rels.map((r) => {
    const p = entById.get(r.primaryEntityId);
    return {
      ...r,
      primary: p ? { id: p.id, code: p.code, name: p.name, family: p.familyName } : null,
      primaryWeight: wById.get(r.primaryEntityId) ?? null,
      supporting: re
        .filter((x) => x.relationshipId === r.id && x.role === "supporting")
        .map((x) => entById.get(x.clientEntityId))
        .filter(Boolean)
        .map((e) => ({ id: e!.id, code: e!.code, name: e!.name, weight: wById.get(e!.id) ?? null })),
      prompts: rp.filter((x) => x.rid === r.id),
      contexts: rc.filter((x) => x.rid === r.id),
    };
  });
}

export async function importRelationships(ctx: Ctx, projectId: string, rows: Array<{ rowNumber: number; data: Record<string, string> }>, meta: { filename: string; sheet: string; mapping: Record<string, string> }) {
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
      const t = (d.type ?? "").toLowerCase().replace(/\s+/g, "_");
      const res = await createRelationship(ctx, projectId, {
        primaryEntityId: p!.id,
        supportingEntityIds: sup.map((x) => x.e!.id),
        attribute: d.attribute,
        relationshipType: t || "associated_with",
        description: d.description,
        contextLabel: d.context,
        source: "import",
        reviewStatus: "pending",
      });
      if (!res.duplicate) created++;
    } catch (e) {
      rejected.push({ row: r.rowNumber, reason: (e as Error).message, data: d });
    }
  }
  await ctx.db.insert(s.importHistory).values({
    workspaceId: ctx.workspaceId,
    projectId,
    kind: "relationships",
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
