/**
 * Client-approved entity set, derived from an immutable master library version.
 * Rule 7: approved data is only changed by explicit user actions; AI produces suggestions.
 */
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import * as s from "@/db/schema";
import { audit, loadClient, type Ctx } from "../access";
import { badRequest, conflict, notFound } from "../errors";
import { code, nextCodeNumber, recordEntityVersion, type ClientEntity } from "./common";
import { loadLibraryVersion } from "./libraries";
import { normalizeName, splitList } from "@/lib/text";

export async function deriveFromMaster(ctx: Ctx, clientId: string, versionId: string) {
  const client = await loadClient(ctx, clientId, true);
  const lv = await loadLibraryVersion(ctx, versionId);
  if (lv.version.status !== "published") throw badRequest("Publish the library version before deriving a client entity set from it.");
  const masters = await ctx.db
    .select({ e: s.entities, family: s.entityFamilies.name })
    .from(s.entities)
    .leftJoin(s.entityFamilies, eq(s.entityFamilies.id, s.entities.familyId))
    .where(eq(s.entities.libraryVersionId, versionId))
    .orderBy(s.entities.code);
  const existing = await ctx.db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, clientId));
  const byMaster = new Set(existing.map((e) => e.masterEntityId).filter(Boolean));
  const byName = new Set(existing.map((e) => normalizeName(e.name)));
  const byCode = new Set(existing.map((e) => e.code.toUpperCase()));
  const masterIds = masters.map((m) => m.e.id);
  const attrs = masterIds.length ? await ctx.db.select().from(s.entityAttributes).where(inArray(s.entityAttributes.entityId, masterIds)) : [];
  const als = masterIds.length ? await ctx.db.select().from(s.entityAliases).where(inArray(s.entityAliases.entityId, masterIds)) : [];
  let next = await nextCodeNumber(ctx.db, s.clientEntities, s.clientEntities.code, s.clientEntities.clientId, clientId, "E");
  let created = 0;
  let skipped = 0;
  const masterToClient = new Map<string, string>();
  for (const { e, family } of masters) {
    if (byMaster.has(e.id) || byName.has(normalizeName(e.name))) {
      skipped++;
      continue;
    }
    // keep the master code so original IDs stay traceable; fall back to a new code on collision
    let c = e.code;
    if (byCode.has(c.toUpperCase())) c = code("E", next++, 3);
    byCode.add(c.toUpperCase());
    const [ce] = await ctx.db
      .insert(s.clientEntities)
      .values({
        clientId,
        code: c,
        masterEntityId: e.id,
        name: e.name,
        familyName: family ?? "Unassigned",
        definition: e.definition,
        level: e.level,
        role: e.role,
        applicabilityType: e.applicabilityType,
        isAudienceConcept: e.isAudienceConcept,
        status: "pending",
        source: "master",
        originalRef: e.originalRef || e.code,
      })
      .returning();
    masterToClient.set(e.id, ce.id);
    for (const a of attrs.filter((x) => x.entityId === e.id))
      await ctx.db.insert(s.entityAttributes).values({ clientEntityId: ce.id, name: a.name, description: a.description, source: "master", status: "approved" });
    for (const a of als.filter((x) => x.entityId === e.id)) await ctx.db.insert(s.entityAliases).values({ clientEntityId: ce.id, alias: a.alias });
    await recordEntityVersion(ctx, ce.id, "created", `Derived from ${lv.library.name} v${lv.version.version}`);
    created++;
  }
  for (const { e } of masters) {
    if (e.parentEntityId && masterToClient.has(e.id) && masterToClient.has(e.parentEntityId))
      await ctx.db.update(s.clientEntities).set({ parentClientEntityId: masterToClient.get(e.parentEntityId)! }).where(eq(s.clientEntities.id, masterToClient.get(e.id)!));
  }
  await ctx.db
    .update(s.clients)
    .set({ baseLibraryVersionId: client.baseLibraryVersionId ?? versionId, entitySetStatus: client.entitySetStatus === "approved" && created === 0 ? "approved" : "in_review", updatedAt: new Date() })
    .where(eq(s.clients.id, clientId));
  await audit(ctx, "entities.derive", "client", clientId, { versionId, created, skipped }, { clientId });
  return { created, skipped };
}

export async function listClientEntities(ctx: Ctx, clientId: string) {
  await loadClient(ctx, clientId);
  const ents = await ctx.db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, clientId)).orderBy(s.clientEntities.code);
  const ids = ents.map((e) => e.id);
  const attrs = ids.length ? await ctx.db.select().from(s.entityAttributes).where(inArray(s.entityAttributes.clientEntityId, ids)) : [];
  const als = ids.length ? await ctx.db.select().from(s.entityAliases).where(inArray(s.entityAliases.clientEntityId, ids)) : [];
  const nameCount = new Map<string, number>();
  for (const e of ents) if (e.status !== "merged" && e.status !== "rejected") nameCount.set(normalizeName(e.name), (nameCount.get(normalizeName(e.name)) ?? 0) + 1);
  const codeById = new Map(ents.map((e) => [e.id, e.code]));
  return ents.map((e) => ({
    ...e,
    attributes: attrs.filter((a) => a.clientEntityId === e.id && a.status === "approved").map((a) => a.name),
    pendingAttributes: attrs.filter((a) => a.clientEntityId === e.id && a.status === "pending").map((a) => ({ id: a.id, name: a.name, description: a.description, source: a.source })),
    aliases: als.filter((a) => a.clientEntityId === e.id).map((a) => a.alias),
    duplicateNameWarning: (nameCount.get(normalizeName(e.name)) ?? 0) > 1,
    parentCode: e.parentClientEntityId ? codeById.get(e.parentClientEntityId) ?? "" : "",
    mergedIntoCode: e.mergedIntoId ? codeById.get(e.mergedIntoId) ?? "" : "",
  }));
}

async function loadEntities(ctx: Ctx, clientId: string, ids: string[]) {
  if (!ids.length) return [] as ClientEntity[];
  const rows = await ctx.db.select().from(s.clientEntities).where(and(eq(s.clientEntities.clientId, clientId), inArray(s.clientEntities.id, ids)));
  if (rows.length !== new Set(ids).size) throw notFound("One or more entities");
  return rows;
}

export async function setEntityStatus(ctx: Ctx, clientId: string, ids: string[], action: "approve" | "exclude" | "restore" | "reset_pending", reason = "") {
  await loadClient(ctx, clientId, true);
  const rows = await loadEntities(ctx, clientId, ids);
  let changed = 0;
  for (const e of rows) {
    if (action === "approve") {
      if (e.status === "merged") throw conflict(`${e.code} was merged into another entity; restore it explicitly first.`);
      if (e.status === "approved") continue;
      if (e.status === "excluded") throw conflict(`${e.code} is excluded. Restore it before approving.`);
      await ctx.db.update(s.clientEntities).set({ status: "approved", approvedAt: new Date(), approvedBy: ctx.userId, updatedAt: new Date(), version: e.version + 1 }).where(eq(s.clientEntities.id, e.id));
      await recordEntityVersion(ctx, e.id, "approved", reason);
    } else if (action === "exclude") {
      if (e.status === "excluded") continue;
      await ctx.db.update(s.clientEntities).set({ status: "excluded", updatedAt: new Date(), version: e.version + 1 }).where(eq(s.clientEntities.id, e.id));
      await ctx.db.insert(s.entityExclusions).values({ clientId, clientEntityId: e.id, masterEntityId: e.masterEntityId, reason, excludedBy: ctx.userId });
      await recordEntityVersion(ctx, e.id, "excluded", reason);
    } else if (action === "restore") {
      if (e.status !== "excluded" && e.status !== "merged" && e.status !== "rejected") continue;
      await ctx.db.update(s.clientEntities).set({ status: "pending", mergedIntoId: null, updatedAt: new Date(), version: e.version + 1 }).where(eq(s.clientEntities.id, e.id));
      await ctx.db
        .update(s.entityExclusions)
        .set({ restoredAt: new Date(), restoredBy: ctx.userId })
        .where(and(eq(s.entityExclusions.clientEntityId, e.id), isNull(s.entityExclusions.restoredAt)));
      await recordEntityVersion(ctx, e.id, "restored", reason);
    } else {
      if (e.status === "pending") continue;
      await ctx.db.update(s.clientEntities).set({ status: "pending", updatedAt: new Date(), version: e.version + 1 }).where(eq(s.clientEntities.id, e.id));
      await recordEntityVersion(ctx, e.id, "returned_to_review", reason);
    }
    changed++;
  }
  if (action !== "approve") {
    const [c] = await ctx.db.select().from(s.clients).where(eq(s.clients.id, clientId));
    if (c.entitySetStatus === "approved" && action !== "exclude") await ctx.db.update(s.clients).set({ entitySetStatus: "in_review" }).where(eq(s.clients.id, clientId));
  }
  await audit(ctx, `entities.${action}`, "client_entity", ids.join(","), { count: changed, reason }, { clientId });
  return changed;
}

export interface ClientEntityPatch {
  name?: string;
  definition?: string;
  familyName?: string;
  level?: string;
  role?: string;
  applicabilityType?: string;
  isAudienceConcept?: boolean;
  criticality?: string;
  attributes?: string[];
  aliases?: string[];
  parentCode?: string;
}

export async function editEntity(ctx: Ctx, clientId: string, id: string, patch: ClientEntityPatch, reason = "") {
  await loadClient(ctx, clientId, true);
  const [e] = await loadEntities(ctx, clientId, [id]);
  const set: Partial<typeof s.clientEntities.$inferInsert> = { updatedAt: new Date(), version: e.version + 1 };
  if (patch.name !== undefined) {
    if (!patch.name.trim()) throw badRequest("Entity name cannot be empty.");
    set.name = patch.name.trim();
  }
  if (patch.definition !== undefined) set.definition = patch.definition;
  if (patch.familyName !== undefined) set.familyName = patch.familyName.trim() || "Unassigned";
  if (patch.level !== undefined) set.level = patch.level;
  if (patch.role !== undefined) set.role = patch.role;
  if (patch.applicabilityType !== undefined) set.applicabilityType = patch.applicabilityType;
  if (patch.isAudienceConcept !== undefined) set.isAudienceConcept = patch.isAudienceConcept;
  if (patch.criticality !== undefined) {
    if (!["critical", "important", "supporting", "not_assessed"].includes(patch.criticality)) throw badRequest("Invalid criticality.");
    set.criticality = patch.criticality;
  }
  if (patch.parentCode !== undefined) {
    if (!patch.parentCode) set.parentClientEntityId = null;
    else {
      const [p] = await ctx.db.select().from(s.clientEntities).where(and(eq(s.clientEntities.clientId, clientId), eq(s.clientEntities.code, patch.parentCode))).limit(1);
      if (!p || p.id === id) throw badRequest("Invalid parent entity.");
      set.parentClientEntityId = p.id;
    }
  }
  await ctx.db.update(s.clientEntities).set(set).where(eq(s.clientEntities.id, id));
  if (patch.attributes) {
    await ctx.db.delete(s.entityAttributes).where(and(eq(s.entityAttributes.clientEntityId, id), eq(s.entityAttributes.status, "approved")));
    for (const a of [...new Set(patch.attributes.map((x) => x.trim()).filter(Boolean))])
      await ctx.db.insert(s.entityAttributes).values({ clientEntityId: id, name: a, source: "manual", status: "approved" });
  }
  if (patch.aliases) {
    await ctx.db.delete(s.entityAliases).where(eq(s.entityAliases.clientEntityId, id));
    for (const a of [...new Set(patch.aliases.map((x) => x.trim()).filter(Boolean))]) await ctx.db.insert(s.entityAliases).values({ clientEntityId: id, alias: a });
  }
  await recordEntityVersion(ctx, id, "edited", reason);
  await audit(ctx, "entities.edit", "client_entity", id, { fields: Object.keys(patch) }, { clientId });
}

export async function addClientEntity(
  ctx: Ctx,
  clientId: string,
  input: { name: string; familyName?: string; definition?: string; attributes?: string[]; aliases?: string[]; level?: string; role?: string; source?: string; sourceRefs?: string[]; isAudienceConcept?: boolean },
  status: "pending" | "approved" = "pending",
) {
  await loadClient(ctx, clientId, true);
  const name = input.name.trim();
  if (!name) throw badRequest("Entity name is required.");
  const all = await ctx.db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, clientId));
  const dup = all.find((e) => normalizeName(e.name) === normalizeName(name) && e.status !== "rejected");
  const n = await nextCodeNumber(ctx.db, s.clientEntities, s.clientEntities.code, s.clientEntities.clientId, clientId, "E");
  const c = code("E", n, 3);
  const [ce] = await ctx.db
    .insert(s.clientEntities)
    .values({
      clientId,
      code: c,
      name,
      familyName: input.familyName?.trim() || "Unassigned",
      definition: input.definition ?? "",
      level: input.level ?? "generic",
      role: input.role ?? "primary",
      isAudienceConcept: !!input.isAudienceConcept,
      status,
      source: input.source ?? "manual",
      sourceRefs: input.sourceRefs ?? [],
      approvedAt: status === "approved" ? new Date() : null,
      approvedBy: status === "approved" ? ctx.userId : null,
    })
    .returning();
  for (const a of [...new Set((input.attributes ?? []).map((x) => x.trim()).filter(Boolean))])
    await ctx.db.insert(s.entityAttributes).values({ clientEntityId: ce.id, name: a, source: input.source ?? "manual", status: "approved" });
  for (const a of input.aliases ?? []) await ctx.db.insert(s.entityAliases).values({ clientEntityId: ce.id, alias: a });
  await recordEntityVersion(ctx, ce.id, status === "approved" ? "created_approved" : "created", input.source ?? "manual");
  await audit(ctx, "entities.add", "client_entity", ce.id, { name, source: input.source, status }, { clientId });
  return { id: ce.id, code: c, duplicateWarning: dup ? `An entity with a similar name already exists (${dup.code} ${dup.name}, ${dup.status}).` : "" };
}

/** Explicit merge: merged entities are retained with status "merged" and a pointer to the kept entity. */
export async function mergeEntities(ctx: Ctx, clientId: string, keepId: string, mergeIds: string[], reason: string) {
  await loadClient(ctx, clientId, true);
  if (!reason.trim()) throw badRequest("A reason is required for merges.");
  const ids = mergeIds.filter((x) => x !== keepId);
  if (!ids.length) throw badRequest("Select at least one entity to merge into the kept entity.");
  const [keep] = await loadEntities(ctx, clientId, [keepId]);
  const merged = await loadEntities(ctx, clientId, ids);
  const keepAttrs = new Set(
    (await ctx.db.select().from(s.entityAttributes).where(eq(s.entityAttributes.clientEntityId, keepId))).map((a) => normalizeName(a.name)),
  );
  const keepAliases = new Set((await ctx.db.select().from(s.entityAliases).where(eq(s.entityAliases.clientEntityId, keepId))).map((a) => normalizeName(a.alias)));
  for (const m of merged) {
    const attrs = await ctx.db.select().from(s.entityAttributes).where(and(eq(s.entityAttributes.clientEntityId, m.id), eq(s.entityAttributes.status, "approved")));
    for (const a of attrs)
      if (!keepAttrs.has(normalizeName(a.name))) {
        keepAttrs.add(normalizeName(a.name));
        await ctx.db.insert(s.entityAttributes).values({ clientEntityId: keepId, name: a.name, description: a.description, source: `merged:${m.code}` });
      }
    for (const alias of [m.name, ...(await ctx.db.select().from(s.entityAliases).where(eq(s.entityAliases.clientEntityId, m.id))).map((a) => a.alias)])
      if (!keepAliases.has(normalizeName(alias))) {
        keepAliases.add(normalizeName(alias));
        await ctx.db.insert(s.entityAliases).values({ clientEntityId: keepId, alias });
      }
    // carry prompt mappings over to the kept entity (originals remain for traceability)
    const pm = await ctx.db.select().from(s.promptEntityMappings).where(eq(s.promptEntityMappings.clientEntityId, m.id));
    for (const p of pm)
      await ctx.db
        .insert(s.promptEntityMappings)
        .values({ promptId: p.promptId, clientEntityId: keepId, reasoning: `Carried over from merged ${m.code}. ${p.reasoning}`, source: p.source })
        .onConflictDoNothing();
    await ctx.db.update(s.clientEntities).set({ status: "merged", mergedIntoId: keepId, updatedAt: new Date(), version: m.version + 1 }).where(eq(s.clientEntities.id, m.id));
    await recordEntityVersion(ctx, m.id, "merged", `Merged into ${keep.code}: ${reason}`);
  }
  await ctx.db.update(s.clientEntities).set({ updatedAt: new Date(), version: keep.version + 1 }).where(eq(s.clientEntities.id, keepId));
  await recordEntityVersion(ctx, keepId, "merge_target", `Absorbed ${merged.map((m) => m.code).join(", ")}: ${reason}`);
  await audit(ctx, "entities.merge", "client_entity", keepId, { merged: merged.map((m) => m.code), reason }, { clientId });
}

export async function approveEntitySet(ctx: Ctx, clientId: string) {
  await loadClient(ctx, clientId, true);
  const ents = await ctx.db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, clientId));
  const approved = ents.filter((e) => e.status === "approved").length;
  const pending = ents.filter((e) => e.status === "pending").length;
  if (approved === 0) throw badRequest("Approve at least one entity first.");
  if (pending > 0) throw badRequest(`${pending} entities are still pending review. Approve or exclude them before approving the entity set.`);
  await ctx.db.update(s.clients).set({ entitySetStatus: "approved", entitySetApprovedAt: new Date() }).where(eq(s.clients.id, clientId));
  await audit(ctx, "entities.set_approved", "client", clientId, { approved }, { clientId });
}

export async function entityHistory(ctx: Ctx, clientId: string, entityId: string) {
  await loadClient(ctx, clientId);
  await loadEntities(ctx, clientId, [entityId]);
  return ctx.db.select().from(s.clientEntityVersions).where(eq(s.clientEntityVersions.clientEntityId, entityId)).orderBy(desc(s.clientEntityVersions.createdAt));
}

export async function reviewPendingAttribute(ctx: Ctx, clientId: string, attributeId: string, decision: "approve" | "reject") {
  await loadClient(ctx, clientId, true);
  const [a] = await ctx.db.select().from(s.entityAttributes).where(eq(s.entityAttributes.id, attributeId)).limit(1);
  if (!a?.clientEntityId) throw notFound("Attribute");
  await loadEntities(ctx, clientId, [a.clientEntityId]);
  await ctx.db.update(s.entityAttributes).set({ status: decision === "approve" ? "approved" : "rejected" }).where(eq(s.entityAttributes.id, attributeId));
  if (decision === "approve") await recordEntityVersion(ctx, a.clientEntityId, "attribute_added", a.name);
}

/** Count reconciliation against the master library (never invents records to reach expected counts). */
export async function reconcile(ctx: Ctx, clientId: string) {
  const client = await loadClient(ctx, clientId);
  const ents = await ctx.db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, clientId));
  let masterCount: number | null = null;
  if (client.baseLibraryVersionId) {
    masterCount = (await ctx.db.select({ id: s.entities.id }).from(s.entities).where(eq(s.entities.libraryVersionId, client.baseLibraryVersionId))).length;
  }
  const excl = await ctx.db
    .select()
    .from(s.entityExclusions)
    .where(and(eq(s.entityExclusions.clientId, clientId), isNull(s.entityExclusions.restoredAt)));
  const uniqueExcluded = new Set(excl.map((x) => x.clientEntityId)).size;
  const fromMaster = ents.filter((e) => e.masterEntityId);
  const counts = {
    masterCount,
    clientTotal: ents.length,
    fromMaster: fromMaster.length,
    added: ents.length - fromMaster.length,
    approved: ents.filter((e) => e.status === "approved").length,
    pending: ents.filter((e) => e.status === "pending").length,
    excluded: ents.filter((e) => e.status === "excluded").length,
    merged: ents.filter((e) => e.status === "merged").length,
    uniqueExcludedIds: uniqueExcluded,
    exclusionRecords: excl.length,
  };
  const discrepancies: string[] = [];
  if (masterCount !== null && fromMaster.length !== masterCount)
    discrepancies.push(`Master library has ${masterCount} entities but ${fromMaster.length} were derived into this client set (same-name entities are skipped on derivation).`);
  if (excl.length !== uniqueExcluded) discrepancies.push(`${excl.length} exclusion records reference ${uniqueExcluded} unique entities (duplicate exclusions in source).`);
  if (masterCount !== null) {
    const expected = masterCount - counts.excluded - counts.merged;
    const actualMasterApprovedOrPending = fromMaster.filter((e) => e.status === "approved" || e.status === "pending").length;
    if (expected !== actualMasterApprovedOrPending)
      discrepancies.push(`Expected ${expected} active master-derived entities (master ${masterCount} - excluded ${counts.excluded} - merged ${counts.merged}) but found ${actualMasterApprovedOrPending}.`);
  }
  return { counts, discrepancies };
}

/* ------------------------------ Suggestions (Rule 7) ------------------------------ */

export async function listSuggestions(ctx: Ctx, clientId: string) {
  await loadClient(ctx, clientId);
  return ctx.db.select().from(s.entitySuggestions).where(eq(s.entitySuggestions.clientId, clientId)).orderBy(desc(s.entitySuggestions.createdAt));
}

export async function resolveSuggestion(ctx: Ctx, clientId: string, suggestionId: string, decision: "accept" | "reject", keepId?: string) {
  await loadClient(ctx, clientId, true);
  const [sg] = await ctx.db.select().from(s.entitySuggestions).where(and(eq(s.entitySuggestions.id, suggestionId), eq(s.entitySuggestions.clientId, clientId))).limit(1);
  if (!sg) throw notFound("Suggestion");
  if (sg.status !== "pending") throw conflict("Suggestion already resolved.");
  if (decision === "accept") {
    const ids = sg.affectedEntityIds;
    const reason = `Accepted suggestion: ${sg.reasoning}`;
    if (sg.kind === "merge") {
      const keep = keepId && ids.includes(keepId) ? keepId : ids[0];
      await mergeEntities(ctx, clientId, keep, ids, reason);
      const pn = String(sg.proposed?.name ?? "");
      if (pn) await editEntity(ctx, clientId, keep, { name: pn, definition: String(sg.proposed?.definition ?? "") || undefined }, reason);
    } else if (sg.kind === "remove") {
      await setEntityStatus(ctx, clientId, ids, "exclude", reason);
    } else if (sg.kind === "edit") {
      await editEntity(ctx, clientId, ids[0], { name: String(sg.proposed?.name ?? "") || undefined, definition: String(sg.proposed?.definition ?? "") || undefined }, reason);
    }
  }
  await ctx.db.update(s.entitySuggestions).set({ status: decision === "accept" ? "accepted" : "rejected", resolvedAt: new Date(), resolvedBy: ctx.userId }).where(eq(s.entitySuggestions.id, suggestionId));
  await audit(ctx, `suggestion.${decision}`, "entity_suggestion", suggestionId, { kind: sg.kind }, { clientId });
}

/* ---------------------------------- Imports ---------------------------------- */

type Row = { rowNumber: number; data: Record<string, string> };

async function matcher(ctx: Ctx, clientId: string) {
  const ents = await ctx.db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, clientId));
  return {
    ents,
    find(codeRef?: string, name?: string) {
      const c = (codeRef ?? "").trim().toUpperCase();
      if (c) {
        const hit = ents.find((e) => e.code.toUpperCase() === c || e.originalRef.toUpperCase() === c);
        if (hit) return hit;
      }
      if (name?.trim()) return ents.find((e) => normalizeName(e.name) === normalizeName(name)) ?? null;
      return null;
    },
  };
}

export async function importExclusions(ctx: Ctx, clientId: string, rows: Row[], meta: { filename: string; sheet: string; mapping: Record<string, string> }) {
  await loadClient(ctx, clientId, true);
  const m = await matcher(ctx, clientId);
  const rejected: Array<{ row: number; reason: string; data: Record<string, unknown> }> = [];
  const toExclude = new Map<string, string>();
  for (const r of rows) {
    // one column is enough: it may hold the entity's name or its ID
    const e = m.find(r.data.code, r.data.name) ?? (r.data.code ? null : m.find(r.data.name));
    if (!e) rejected.push({ row: r.rowNumber, reason: `No client entity matches ID "${r.data.code ?? ""}" / name "${r.data.name ?? ""}"`, data: r.data });
    else toExclude.set(e.id, r.data.reason ?? "Imported exclusion list");
  }
  for (const [id, reason] of toExclude) await setEntityStatus(ctx, clientId, [id], "exclude", reason);
  await ctx.db.insert(s.importHistory).values({
    workspaceId: ctx.workspaceId,
    clientId,
    kind: "exclusions",
    filename: meta.filename,
    sheet: meta.sheet,
    columnMapping: meta.mapping,
    totalRows: rows.length,
    acceptedRows: toExclude.size,
    rejectedRows: rejected.length,
    rejected,
    summary: { uniqueExcludedIds: toExclude.size, duplicateRows: rows.length - rejected.length - toExclude.size },
    createdBy: ctx.userId,
  });
  return { total: rows.length, uniqueExcluded: toExclude.size, duplicateRows: rows.length - rejected.length - toExclude.size, rejected };
}

export async function importApprovedEntities(ctx: Ctx, clientId: string, rows: Row[], meta: { filename: string; sheet: string; mapping: Record<string, string> }) {
  await loadClient(ctx, clientId, true);
  const m = await matcher(ctx, clientId);
  const rejected: Array<{ row: number; reason: string; data: Record<string, unknown> }> = [];
  let approved = 0,
    excluded = 0,
    added = 0;
  for (const r of rows) {
    const d = r.data;
    if (!d.name?.trim() && !d.code?.trim()) {
      rejected.push({ row: r.rowNumber, reason: "Missing entity ID and name", data: d });
      continue;
    }
    const status = (d.status ?? "approved").toLowerCase();
    const target = /exclu|remov|reject|^no$/.test(status) ? "exclude" : /pend|review/.test(status) ? "pending" : "approve";
    let e = m.find(d.code, d.name);
    if (!e) {
      if (!d.name?.trim()) {
        rejected.push({ row: r.rowNumber, reason: `Entity ID ${d.code} not found and no name given`, data: d });
        continue;
      }
      const res = await addClientEntity(ctx, clientId, { name: d.name, familyName: d.family, definition: d.definition, attributes: splitList(d.attributes), source: "import" });
      [e] = await ctx.db.select().from(s.clientEntities).where(eq(s.clientEntities.id, res.id));
      m.ents.push(e);
      if (d.code) await ctx.db.update(s.clientEntities).set({ originalRef: d.code }).where(eq(s.clientEntities.id, e.id));
      added++;
    }
    if (target === "approve") {
      if (e.status === "excluded") await setEntityStatus(ctx, clientId, [e.id], "restore", "Imported as approved");
      await setEntityStatus(ctx, clientId, [e.id], "approve", "Imported approved entity list");
      approved++;
    } else if (target === "exclude") {
      await setEntityStatus(ctx, clientId, [e.id], "exclude", "Imported as excluded");
      excluded++;
    }
  }
  await ctx.db.insert(s.importHistory).values({
    workspaceId: ctx.workspaceId,
    clientId,
    kind: "approved_entities",
    filename: meta.filename,
    sheet: meta.sheet,
    columnMapping: meta.mapping,
    totalRows: rows.length,
    acceptedRows: rows.length - rejected.length,
    rejectedRows: rejected.length,
    rejected,
    summary: { approved, excluded, added },
    createdBy: ctx.userId,
  });
  return { total: rows.length, approved, excluded, added, rejected };
}
