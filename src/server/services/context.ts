/**
 * Project context layer: named contextual instances, sources, entity applicability.
 * Generic entities are never duplicated or deleted here; applicability only controls project usage.
 */
import { and, eq, inArray } from "drizzle-orm";
import * as s from "@/db/schema";
import { audit, loadProject, type Ctx } from "../access";
import { badRequest, notFound } from "../errors";
import { approvedEntities, code, entityCodeMap, nextCodeNumber } from "./common";
import { safeFetchText, htmlToText } from "@/lib/security/safe-fetch";
import { splitList } from "@/lib/text";

export const CONTEXT_TYPES = ["geography", "locality", "product", "service", "persona", "occasion", "business_category", "custom"];
export const APPLICABILITY = ["applicable", "conditional", "not_applicable", "requires_review"];

export async function contextState(ctx: Ctx, projectId: string) {
  const { project, client } = await loadProject(ctx, projectId);
  const instances = await ctx.db.select().from(s.contextInstances).where(eq(s.contextInstances.projectId, projectId)).orderBy(s.contextInstances.code);
  const sources = await ctx.db.select().from(s.contextSources).where(eq(s.contextSources.projectId, projectId)).orderBy(s.contextSources.createdAt);
  const links = instances.length ? await ctx.db.select().from(s.contextInstanceSources).where(inArray(s.contextInstanceSources.contextInstanceId, instances.map((i) => i.id))) : [];
  const ents = await approvedEntities(ctx.db, client.id);
  const appl = await ctx.db.select().from(s.entityContextApplicability).where(eq(s.entityContextApplicability.projectId, projectId));
  const entById = new Map(ents.map((e) => [e.id, e]));
  const allEnts = await ctx.db.select({ id: s.clientEntities.id, code: s.clientEntities.code, name: s.clientEntities.name }).from(s.clientEntities).where(eq(s.clientEntities.clientId, client.id));
  const anyById = new Map(allEnts.map((e) => [e.id, e]));
  return {
    project,
    client,
    instances: instances.map((i) => ({
      ...i,
      entity: i.clientEntityId ? anyById.get(i.clientEntityId) ?? null : null,
      sources: links
        .filter((l) => l.contextInstanceId === i.id)
        .map((l) => {
          const src = sources.find((x) => x.id === l.sourceId);
          return { id: l.sourceId, url: src?.url ?? "", title: src?.title ?? "", excerpt: l.excerpt, verificationStatus: src?.verificationStatus ?? "", verifiedAt: src?.verifiedAt ?? null };
        }),
    })),
    sources,
    applicability: ents.map((e) => {
      const a = appl.find((x) => x.clientEntityId === e.id);
      return {
        entity: e,
        applicability: a?.applicability ?? "requires_review",
        reason: a?.reason ?? "",
        source: a?.source ?? "",
        userReviewed: a?.userReviewed ?? false,
        reviewed: !!a && a.applicability !== "requires_review",
      };
    }),
    entById,
  };
}

export async function upsertInstance(
  ctx: Ctx,
  projectId: string,
  input: { id?: string; clientEntityId?: string | null; contextType?: string; name: string; attributes?: string[]; relationship?: string; applicability?: string; notes?: string; source?: string; verificationStatus?: string },
) {
  const { client } = await loadProject(ctx, projectId, true);
  if (!input.name?.trim()) throw badRequest("Named instance is required.");
  if (input.contextType && !CONTEXT_TYPES.includes(input.contextType)) throw badRequest("Invalid context type.");
  if (input.applicability && !APPLICABILITY.includes(input.applicability)) throw badRequest("Invalid applicability.");
  if (input.clientEntityId) {
    const [e] = await ctx.db.select().from(s.clientEntities).where(and(eq(s.clientEntities.id, input.clientEntityId), eq(s.clientEntities.clientId, client.id))).limit(1);
    if (!e) throw badRequest("Unknown generic entity.");
  }
  const values = {
    clientEntityId: input.clientEntityId ?? null,
    contextType: input.contextType ?? "custom",
    name: input.name.trim(),
    attributes: input.attributes ?? [],
    relationship: input.relationship ?? "",
    applicability: input.applicability ?? "requires_review",
    notes: input.notes ?? "",
    updatedAt: new Date(),
  };
  if (input.id) {
    const [cur] = await ctx.db.select().from(s.contextInstances).where(and(eq(s.contextInstances.id, input.id), eq(s.contextInstances.projectId, projectId))).limit(1);
    if (!cur) throw notFound("Context instance");
    await ctx.db.update(s.contextInstances).set({ ...values, ...(input.verificationStatus ? { verificationStatus: input.verificationStatus } : {}) }).where(eq(s.contextInstances.id, input.id));
    await markContextChanged(ctx, projectId);
    return input.id;
  }
  const n = await nextCodeNumber(ctx.db, s.contextInstances, s.contextInstances.code, s.contextInstances.projectId, projectId, "C");
  const [row] = await ctx.db
    .insert(s.contextInstances)
    .values({ ...values, projectId, code: code("C", n, 3), source: input.source ?? "manual", verificationStatus: input.verificationStatus ?? "requires_verification" })
    .returning();
  await markContextChanged(ctx, projectId);
  await audit(ctx, "context.instance_add", "context_instance", row.id, { name: row.name }, { projectId });
  return row.id;
}

export async function setInstanceReview(ctx: Ctx, projectId: string, ids: string[], reviewStatus: "approved" | "rejected" | "pending") {
  await loadProject(ctx, projectId, true);
  if (!ids.length) return;
  await ctx.db.update(s.contextInstances).set({ reviewStatus, updatedAt: new Date() }).where(and(eq(s.contextInstances.projectId, projectId), inArray(s.contextInstances.id, ids)));
  await markContextChanged(ctx, projectId);
  await audit(ctx, `context.instance_${reviewStatus}`, "context_instance", ids.join(","), {}, { projectId });
}

export async function addSource(ctx: Ctx, projectId: string, input: { url?: string; title?: string; text?: string; verified?: boolean }) {
  await loadProject(ctx, projectId, true);
  if (!input.url && !input.text) throw badRequest("Provide a source URL or source text.");
  if (input.url) new URL(input.url);
  const [row] = await ctx.db
    .insert(s.contextSources)
    .values({
      projectId,
      url: input.url ?? "",
      title: input.title ?? "",
      extractedText: (input.text ?? "").slice(0, 100000),
      sourceKind: "manual",
      verificationStatus: input.verified ? "verified" : "unverified",
      verifiedAt: input.verified ? new Date() : null,
    })
    .returning();
  return row.id;
}

export async function extractSource(ctx: Ctx, projectId: string, url: string) {
  await loadProject(ctx, projectId, true);
  const res = await safeFetchText(url);
  const { title, text } = res.contentType.includes("html") ? htmlToText(res.body) : { title: url, text: res.body };
  const [row] = await ctx.db
    .insert(s.contextSources)
    .values({ projectId, url: res.finalUrl, title, extractedText: text.slice(0, 100000), sourceKind: "website_extract", verificationStatus: "unverified" })
    .returning();
  return { id: row.id, title, chars: text.length };
}

export async function setSourceVerification(ctx: Ctx, projectId: string, sourceId: string, status: "verified" | "unverified" | "disputed") {
  await loadProject(ctx, projectId, true);
  await ctx.db
    .update(s.contextSources)
    .set({ verificationStatus: status, verifiedAt: status === "verified" ? new Date() : null })
    .where(and(eq(s.contextSources.id, sourceId), eq(s.contextSources.projectId, projectId)));
  // instances linked only to verified sources become verified; disputed propagate
  const links = await ctx.db.select().from(s.contextInstanceSources).where(eq(s.contextInstanceSources.sourceId, sourceId));
  for (const l of links) await recomputeInstanceVerification(ctx, l.contextInstanceId);
}

export async function linkSource(ctx: Ctx, projectId: string, instanceId: string, sourceId: string, excerpt: string) {
  await loadProject(ctx, projectId, true);
  const [inst] = await ctx.db.select().from(s.contextInstances).where(and(eq(s.contextInstances.id, instanceId), eq(s.contextInstances.projectId, projectId))).limit(1);
  const [src] = await ctx.db.select().from(s.contextSources).where(and(eq(s.contextSources.id, sourceId), eq(s.contextSources.projectId, projectId))).limit(1);
  if (!inst || !src) throw notFound("Instance or source");
  await ctx.db
    .insert(s.contextInstanceSources)
    .values({ contextInstanceId: instanceId, sourceId, excerpt })
    .onConflictDoUpdate({ target: [s.contextInstanceSources.contextInstanceId, s.contextInstanceSources.sourceId], set: { excerpt } });
  await recomputeInstanceVerification(ctx, instanceId);
}

async function recomputeInstanceVerification(ctx: Ctx, instanceId: string) {
  const rows = await ctx.db
    .select({ st: s.contextSources.verificationStatus })
    .from(s.contextInstanceSources)
    .innerJoin(s.contextSources, eq(s.contextSources.id, s.contextInstanceSources.sourceId))
    .where(eq(s.contextInstanceSources.contextInstanceId, instanceId));
  const status = rows.some((r) => r.st === "disputed") ? "disputed" : rows.some((r) => r.st === "verified") ? "verified" : "requires_verification";
  await ctx.db.update(s.contextInstances).set({ verificationStatus: status }).where(eq(s.contextInstances.id, instanceId));
}

export async function setApplicability(ctx: Ctx, projectId: string, entries: Array<{ entityId: string; applicability: string; reason?: string }>, source = "manual") {
  const { client } = await loadProject(ctx, projectId, true);
  const ids = entries.map((e) => e.entityId);
  const ents = ids.length ? await ctx.db.select().from(s.clientEntities).where(and(eq(s.clientEntities.clientId, client.id), inArray(s.clientEntities.id, ids))) : [];
  if (ents.length !== new Set(ids).size) throw badRequest("Unknown entity.");
  for (const e of entries) {
    if (!APPLICABILITY.includes(e.applicability)) throw badRequest("Invalid applicability.");
    const set = { applicability: e.applicability, reason: e.reason ?? "", source, userReviewed: source === "manual", updatedAt: new Date() };
    await ctx.db
      .insert(s.entityContextApplicability)
      .values({ projectId, clientEntityId: e.entityId, ...set })
      .onConflictDoUpdate({ target: [s.entityContextApplicability.projectId, s.entityContextApplicability.clientEntityId], set });
  }
  await markContextChanged(ctx, projectId);
  await audit(ctx, "context.applicability", "project", projectId, { count: entries.length, source }, { projectId });
}

export async function confirmApplicability(ctx: Ctx, projectId: string, entityIds: string[]) {
  await loadProject(ctx, projectId, true);
  if (!entityIds.length) return;
  await ctx.db
    .update(s.entityContextApplicability)
    .set({ userReviewed: true })
    .where(and(eq(s.entityContextApplicability.projectId, projectId), inArray(s.entityContextApplicability.clientEntityId, entityIds)));
}

/** Any change after approval invalidates the approval and marks topics potentially outdated. */
async function markContextChanged(ctx: Ctx, projectId: string) {
  const [p] = await ctx.db.select().from(s.projects).where(eq(s.projects.id, projectId)).limit(1);
  if (p?.contextApprovedAt) {
    await ctx.db.update(s.projects).set({ contextApprovedAt: null }).where(eq(s.projects.id, projectId));
    await ctx.db.update(s.topics).set({ isOutdated: true }).where(and(eq(s.topics.projectId, projectId), eq(s.topics.topicType, "context_specific")));
  }
}

export async function approveContextLayer(ctx: Ctx, projectId: string) {
  const { client } = await loadProject(ctx, projectId, true);
  const st = await contextState(ctx, projectId);
  const pendingInst = st.instances.filter((i) => i.reviewStatus === "pending").length;
  if (pendingInst) throw badRequest(`${pendingInst} context instances are still pending review.`);
  const unreviewed = st.applicability.filter((a) => !a.reviewed).length;
  if (unreviewed) throw badRequest(`${unreviewed} entities still have applicability "Requires Review".`);
  const unconfirmed = st.applicability.filter((a) => a.reviewed && !a.userReviewed).length;
  if (unconfirmed) throw badRequest(`${unconfirmed} AI-suggested applicability values have not been confirmed.`);
  await ctx.db.update(s.projects).set({ contextApprovedAt: new Date() }).where(eq(s.projects.id, projectId));
  await audit(ctx, "context.approved", "project", projectId, { instances: st.instances.length }, { clientId: client.id, projectId });
}

export async function importContext(ctx: Ctx, projectId: string, rows: Array<{ rowNumber: number; data: Record<string, string> }>, meta: { filename: string; sheet: string; mapping: Record<string, string> }) {
  const { client } = await loadProject(ctx, projectId, true);
  const cmap = await entityCodeMap(ctx.db, client.id);
  const rejected: Array<{ row: number; reason: string; data: Record<string, unknown> }> = [];
  let created = 0;
  for (const r of rows) {
    const d = r.data;
    if (!d.name) {
      rejected.push({ row: r.rowNumber, reason: "Missing named instance", data: d });
      continue;
    }
    const e = d.entity ? cmap.resolve(d.entity) : null;
    if (d.entity && !e) {
      rejected.push({ row: r.rowNumber, reason: `Generic entity "${d.entity}" not found`, data: d });
      continue;
    }
    const ct = (d.contextType ?? "").toLowerCase().replace(/\s+/g, "_");
    const ap = (d.applicability ?? "").toLowerCase().replace(/\s+/g, "_");
    const id = await upsertInstance(ctx, projectId, {
      clientEntityId: e?.id ?? null,
      contextType: CONTEXT_TYPES.includes(ct) ? ct : "custom",
      name: d.name,
      attributes: splitList(d.attributes),
      relationship: d.relationship,
      applicability: APPLICABILITY.includes(ap) ? ap : "requires_review",
      source: "import",
    });
    if (d.sourceUrl) {
      let ok = true;
      try {
        new URL(d.sourceUrl);
      } catch {
        ok = false;
      }
      if (ok) {
        const sid = await addSource(ctx, projectId, { url: d.sourceUrl, title: d.sourceTitle ?? "", text: d.excerpt ?? "" });
        await linkSource(ctx, projectId, id, sid, d.excerpt ?? "");
      }
    }
    created++;
  }
  await ctx.db.insert(s.importHistory).values({
    workspaceId: ctx.workspaceId,
    projectId,
    kind: "context",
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
