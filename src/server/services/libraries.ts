/**
 * Industry configuration layer: industries, reusable entity libraries and immutable published versions.
 * Published master versions are never modified - edits happen in a new draft version.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import * as s from "@/db/schema";
import { audit, requireWrite, type Ctx } from "../access";
import { badRequest, conflict, notFound } from "../errors";
import { code, nextCodeNumber } from "./common";
import { splitList, normalizeName } from "@/lib/text";

export async function listIndustries(ctx: Ctx) {
  return ctx.db.select().from(s.industries).where(eq(s.industries.workspaceId, ctx.workspaceId)).orderBy(s.industries.name);
}

export async function upsertIndustry(
  ctx: Ctx,
  input: { id?: string; name: string; description?: string; journeyStages?: string[]; contentGenres?: string[]; restrictions?: string },
) {
  requireWrite(ctx);
  const values = {
    name: input.name.trim(),
    description: input.description ?? "",
    journeyStages: input.journeyStages ?? [],
    contentGenres: input.contentGenres ?? [],
    restrictions: input.restrictions ?? "",
  };
  if (!values.name) throw badRequest("Industry name is required.");
  if (input.id) {
    const [ind] = await ctx.db.select().from(s.industries).where(eq(s.industries.id, input.id)).limit(1);
    if (!ind || ind.workspaceId !== ctx.workspaceId) throw notFound("Industry");
    await ctx.db.update(s.industries).set(values).where(eq(s.industries.id, input.id));
    await audit(ctx, "industry.update", "industry", input.id, values);
    return input.id;
  }
  const existing = await ctx.db
    .select()
    .from(s.industries)
    .where(and(eq(s.industries.workspaceId, ctx.workspaceId), eq(s.industries.name, values.name)))
    .limit(1);
  if (existing[0]) throw conflict(`Industry "${values.name}" already exists.`);
  const [row] = await ctx.db.insert(s.industries).values({ ...values, workspaceId: ctx.workspaceId }).returning();
  await audit(ctx, "industry.create", "industry", row.id, values);
  return row.id;
}

export async function loadIndustry(ctx: Ctx, id: string) {
  const [ind] = await ctx.db.select().from(s.industries).where(eq(s.industries.id, id)).limit(1);
  if (!ind || ind.workspaceId !== ctx.workspaceId) throw notFound("Industry");
  return ind;
}

export async function listLibraries(ctx: Ctx) {
  const libs = await ctx.db
    .select({ lib: s.entityLibraries, industry: s.industries })
    .from(s.entityLibraries)
    .innerJoin(s.industries, eq(s.industries.id, s.entityLibraries.industryId))
    .where(eq(s.entityLibraries.workspaceId, ctx.workspaceId))
    .orderBy(s.entityLibraries.name);
  const versions = libs.length
    ? await ctx.db
        .select()
        .from(s.entityLibraryVersions)
        .where(inArray(s.entityLibraryVersions.libraryId, libs.map((l) => l.lib.id)))
        .orderBy(desc(s.entityLibraryVersions.version))
    : [];
  const counts = versions.length
    ? await ctx.db
        .select({ v: s.entities.libraryVersionId, id: s.entities.id })
        .from(s.entities)
        .where(inArray(s.entities.libraryVersionId, versions.map((v) => v.id)))
    : [];
  const countMap = new Map<string, number>();
  for (const c of counts) countMap.set(c.v, (countMap.get(c.v) ?? 0) + 1);
  return libs.map((l) => ({
    ...l.lib,
    industry: l.industry,
    versions: versions.filter((v) => v.libraryId === l.lib.id).map((v) => ({ ...v, entityCount: countMap.get(v.id) ?? 0 })),
  }));
}

export async function loadLibraryVersion(ctx: Ctx, versionId: string) {
  const [row] = await ctx.db
    .select({ version: s.entityLibraryVersions, library: s.entityLibraries })
    .from(s.entityLibraryVersions)
    .innerJoin(s.entityLibraries, eq(s.entityLibraries.id, s.entityLibraryVersions.libraryId))
    .where(eq(s.entityLibraryVersions.id, versionId))
    .limit(1);
  if (!row || row.library.workspaceId !== ctx.workspaceId) throw notFound("Library version");
  return row;
}

export async function createLibrary(ctx: Ctx, input: { industryId: string; name: string; description?: string }) {
  requireWrite(ctx);
  await loadIndustry(ctx, input.industryId);
  if (!input.name.trim()) throw badRequest("Library name is required.");
  const [lib] = await ctx.db
    .insert(s.entityLibraries)
    .values({ workspaceId: ctx.workspaceId, industryId: input.industryId, name: input.name.trim(), description: input.description ?? "" })
    .returning();
  const [v] = await ctx.db.insert(s.entityLibraryVersions).values({ libraryId: lib.id, version: 1, status: "draft", createdBy: ctx.userId }).returning();
  await audit(ctx, "library.create", "entity_library", lib.id, { name: lib.name });
  return { libraryId: lib.id, versionId: v.id };
}

export async function requireDraft(ctx: Ctx, versionId: string) {
  const row = await loadLibraryVersion(ctx, versionId);
  if (row.version.status !== "draft") throw conflict("Published master library versions are immutable. Create a new draft version to make changes.");
  return row;
}

export async function getOrCreateFamily(ctx: Ctx, versionId: string, name: string, description = "") {
  const clean = name.trim() || "Unassigned";
  const [f] = await ctx.db
    .select()
    .from(s.entityFamilies)
    .where(and(eq(s.entityFamilies.libraryVersionId, versionId), eq(s.entityFamilies.name, clean)))
    .limit(1);
  if (f) return f.id;
  const count = await ctx.db.select({ id: s.entityFamilies.id }).from(s.entityFamilies).where(eq(s.entityFamilies.libraryVersionId, versionId));
  const [row] = await ctx.db.insert(s.entityFamilies).values({ libraryVersionId: versionId, name: clean, description, sort: count.length }).returning();
  return row.id;
}

export interface MasterEntityInput {
  code?: string;
  name: string;
  family?: string;
  definition?: string;
  attributes?: string[];
  aliases?: string[];
  parent?: string;
  level?: string;
  role?: string;
  applicability?: string;
  isAudienceConcept?: boolean;
  source?: string;
  originalRef?: string;
  sourceRow?: number;
}

const LEVELS = ["generic", "sub_entity", "specific_concept", "named_instance"];
const ROLES = ["primary", "secondary", "attribute_concept", "contextual", "conditional"];
const APPL = ["universal", "conditional", "contextual"];
const pick = (v: string | undefined, allowed: string[], d: string) => {
  const n = (v ?? "").toLowerCase().trim().replace(/[\s-]+/g, "_");
  if (allowed.includes(n)) return n;
  const hit = allowed.find((a) => n.startsWith(a.split("_")[0]));
  return hit ?? d;
};

/** Adds master entities to a DRAFT version. Duplicate names inside the version are flagged, not merged. */
export async function addMasterEntities(ctx: Ctx, versionId: string, items: MasterEntityInput[]) {
  await requireDraft(ctx, versionId);
  const existing = await ctx.db.select().from(s.entities).where(eq(s.entities.libraryVersionId, versionId));
  const names = new Map(existing.map((e) => [normalizeName(e.name), e.code]));
  const codes = new Set(existing.map((e) => e.code.toUpperCase()));
  let next = await nextCodeNumber(ctx.db, s.entities, s.entities.code, s.entities.libraryVersionId, versionId, "E");
  const duplicates: Array<{ name: string; existingCode: string }> = [];
  const created: string[] = [];
  const pendingParents: Array<{ id: string; parent: string }> = [];
  for (const it of items) {
    const name = it.name?.trim();
    if (!name) continue;
    const nn = normalizeName(name);
    if (names.has(nn)) duplicates.push({ name, existingCode: names.get(nn)! });
    let c = (it.code ?? "").trim();
    if (!c || codes.has(c.toUpperCase())) c = code("E", next++, 3);
    while (codes.has(c.toUpperCase())) c = code("E", next++, 3);
    codes.add(c.toUpperCase());
    const familyId = await getOrCreateFamily(ctx, versionId, it.family ?? "Unassigned");
    const [row] = await ctx.db
      .insert(s.entities)
      .values({
        libraryVersionId: versionId,
        code: c,
        name,
        familyId,
        definition: it.definition ?? "",
        level: pick(it.level, LEVELS, "generic"),
        role: pick(it.role, ROLES, "primary"),
        applicabilityType: pick(it.applicability, APPL, "universal"),
        isAudienceConcept: !!it.isAudienceConcept || /persona|buyer type|audience/i.test(it.role ?? ""),
        source: it.source ?? "manual",
        originalRef: it.originalRef ?? it.code ?? "",
        sourceRow: it.sourceRow,
      })
      .returning();
    names.set(nn, c);
    created.push(row.id);
    for (const a of it.attributes ?? []) await ctx.db.insert(s.entityAttributes).values({ entityId: row.id, name: a, source: it.source ?? "manual" });
    for (const a of it.aliases ?? []) await ctx.db.insert(s.entityAliases).values({ entityId: row.id, alias: a });
    if (it.parent) pendingParents.push({ id: row.id, parent: it.parent });
  }
  if (pendingParents.length) {
    const all = await ctx.db.select().from(s.entities).where(eq(s.entities.libraryVersionId, versionId));
    for (const p of pendingParents) {
      const parent = all.find((e) => e.code.toUpperCase() === p.parent.toUpperCase() || normalizeName(e.name) === normalizeName(p.parent));
      if (parent && parent.id !== p.id) await ctx.db.update(s.entities).set({ parentEntityId: parent.id }).where(eq(s.entities.id, p.id));
    }
  }
  return { created: created.length, duplicates };
}

export async function updateMasterEntity(ctx: Ctx, entityId: string, patch: Partial<MasterEntityInput>) {
  const [e] = await ctx.db.select().from(s.entities).where(eq(s.entities.id, entityId)).limit(1);
  if (!e) throw notFound("Entity");
  await requireDraft(ctx, e.libraryVersionId);
  const set: Partial<typeof s.entities.$inferInsert> = { updatedAt: new Date(), version: e.version + 1 };
  if (patch.name !== undefined) set.name = patch.name.trim();
  if (patch.definition !== undefined) set.definition = patch.definition;
  if (patch.family !== undefined) set.familyId = await getOrCreateFamily(ctx, e.libraryVersionId, patch.family);
  if (patch.level !== undefined) set.level = pick(patch.level, LEVELS, e.level);
  if (patch.role !== undefined) set.role = pick(patch.role, ROLES, e.role);
  if (patch.applicability !== undefined) set.applicabilityType = pick(patch.applicability, APPL, e.applicabilityType);
  if (patch.isAudienceConcept !== undefined) set.isAudienceConcept = patch.isAudienceConcept;
  await ctx.db.update(s.entities).set(set).where(eq(s.entities.id, entityId));
  if (patch.attributes) {
    await ctx.db.delete(s.entityAttributes).where(eq(s.entityAttributes.entityId, entityId));
    for (const a of patch.attributes) await ctx.db.insert(s.entityAttributes).values({ entityId, name: a });
  }
  if (patch.aliases) {
    await ctx.db.delete(s.entityAliases).where(eq(s.entityAliases.entityId, entityId));
    for (const a of patch.aliases) await ctx.db.insert(s.entityAliases).values({ entityId, alias: a });
  }
}

/** Removing from a DRAFT master version only (never from a published one). */
export async function deleteDraftMasterEntities(ctx: Ctx, versionId: string, entityIds: string[]) {
  await requireDraft(ctx, versionId);
  if (!entityIds.length) return 0;
  const rows = await ctx.db.delete(s.entities).where(and(eq(s.entities.libraryVersionId, versionId), inArray(s.entities.id, entityIds))).returning();
  await audit(ctx, "library.draft_entities_deleted", "entity_library_version", versionId, { ids: rows.map((r) => r.code) });
  return rows.length;
}

export async function publishVersion(ctx: Ctx, versionId: string) {
  const row = await requireDraft(ctx, versionId);
  const ents = await ctx.db.select({ id: s.entities.id }).from(s.entities).where(eq(s.entities.libraryVersionId, versionId));
  if (ents.length === 0) throw badRequest("Cannot publish an empty library version.");
  await ctx.db.update(s.entityLibraryVersions).set({ status: "published", publishedAt: new Date() }).where(eq(s.entityLibraryVersions.id, versionId));
  await audit(ctx, "library.publish", "entity_library_version", versionId, { library: row.library.name, version: row.version.version, entities: ents.length });
}

/** New draft version copied from an existing version (published versions stay untouched). */
export async function newDraftFrom(ctx: Ctx, versionId: string) {
  requireWrite(ctx);
  const src = await loadLibraryVersion(ctx, versionId);
  const versions = await ctx.db.select().from(s.entityLibraryVersions).where(eq(s.entityLibraryVersions.libraryId, src.library.id));
  if (versions.some((v) => v.status === "draft")) throw conflict("This library already has a draft version.");
  const nextV = Math.max(...versions.map((v) => v.version)) + 1;
  const [nv] = await ctx.db
    .insert(s.entityLibraryVersions)
    .values({ libraryId: src.library.id, version: nextV, status: "draft", source: "copy", notes: `Copied from v${src.version.version}`, createdBy: ctx.userId })
    .returning();
  const fams = await ctx.db.select().from(s.entityFamilies).where(eq(s.entityFamilies.libraryVersionId, versionId));
  const famMap = new Map<string, string>();
  for (const f of fams) {
    const [nf] = await ctx.db.insert(s.entityFamilies).values({ libraryVersionId: nv.id, name: f.name, description: f.description, sort: f.sort }).returning();
    famMap.set(f.id, nf.id);
  }
  const ents = await ctx.db.select().from(s.entities).where(eq(s.entities.libraryVersionId, versionId));
  const idMap = new Map<string, string>();
  for (const e of ents) {
    const [ne] = await ctx.db
      .insert(s.entities)
      .values({ ...e, id: undefined, libraryVersionId: nv.id, familyId: e.familyId ? famMap.get(e.familyId) : null, parentEntityId: null, createdAt: undefined, updatedAt: undefined })
      .returning();
    idMap.set(e.id, ne.id);
  }
  for (const e of ents) if (e.parentEntityId && idMap.get(e.parentEntityId)) await ctx.db.update(s.entities).set({ parentEntityId: idMap.get(e.parentEntityId)! }).where(eq(s.entities.id, idMap.get(e.id)!));
  const ids = ents.map((e) => e.id);
  if (ids.length) {
    const attrs = await ctx.db.select().from(s.entityAttributes).where(inArray(s.entityAttributes.entityId, ids));
    for (const a of attrs) await ctx.db.insert(s.entityAttributes).values({ entityId: idMap.get(a.entityId!)!, name: a.name, description: a.description, source: a.source });
    const als = await ctx.db.select().from(s.entityAliases).where(inArray(s.entityAliases.entityId, ids));
    for (const a of als) await ctx.db.insert(s.entityAliases).values({ entityId: idMap.get(a.entityId!)!, alias: a.alias });
  }
  await audit(ctx, "library.new_draft", "entity_library_version", nv.id, { from: versionId });
  return nv.id;
}

export async function masterEntitiesWithDetail(ctx: Ctx, versionId: string) {
  await loadLibraryVersion(ctx, versionId);
  const ents = await ctx.db
    .select({ e: s.entities, family: s.entityFamilies.name })
    .from(s.entities)
    .leftJoin(s.entityFamilies, eq(s.entityFamilies.id, s.entities.familyId))
    .where(eq(s.entities.libraryVersionId, versionId))
    .orderBy(s.entities.code);
  const ids = ents.map((x) => x.e.id);
  const attrs = ids.length ? await ctx.db.select().from(s.entityAttributes).where(inArray(s.entityAttributes.entityId, ids)) : [];
  const als = ids.length ? await ctx.db.select().from(s.entityAliases).where(inArray(s.entityAliases.entityId, ids)) : [];
  const codeById = new Map(ents.map((x) => [x.e.id, x.e.code]));
  return ents.map(({ e, family }) => ({
    ...e,
    family: family ?? "Unassigned",
    attributes: attrs.filter((a) => a.entityId === e.id).map((a) => a.name),
    aliases: als.filter((a) => a.entityId === e.id).map((a) => a.alias),
    parentCode: e.parentEntityId ? codeById.get(e.parentEntityId) ?? "" : "",
  }));
}

/** Import master entities from mapped rows into a draft version. */
export async function importMasterEntities(
  ctx: Ctx,
  versionId: string,
  rows: Array<{ rowNumber: number; data: Record<string, string> }>,
  meta: { filename: string; sheet: string; mapping: Record<string, string> },
) {
  const lv = await requireDraft(ctx, versionId);
  const rejected: Array<{ row: number; reason: string; data: Record<string, unknown> }> = [];
  const items: MasterEntityInput[] = [];
  const seenCodes = new Set<string>();
  for (const r of rows) {
    const d = r.data;
    if (!d.name?.trim()) {
      rejected.push({ row: r.rowNumber, reason: "Missing entity name", data: d });
      continue;
    }
    if (d.code && seenCodes.has(d.code.toUpperCase())) {
      rejected.push({ row: r.rowNumber, reason: `Duplicate entity ID ${d.code} in file`, data: d });
      continue;
    }
    if (d.code) seenCodes.add(d.code.toUpperCase());
    items.push({
      code: d.code,
      name: d.name,
      family: d.family,
      definition: d.definition,
      attributes: splitList(d.attributes),
      aliases: splitList(d.aliases),
      parent: d.parent,
      level: d.level,
      role: d.role,
      applicability: d.applicability,
      source: "import",
      originalRef: d.code ?? "",
      sourceRow: r.rowNumber,
    });
  }
  const res = await addMasterEntities(ctx, versionId, items);
  const [hist] = await ctx.db
    .insert(s.importHistory)
    .values({
      workspaceId: ctx.workspaceId,
      kind: "master_entities",
      filename: meta.filename,
      sheet: meta.sheet,
      columnMapping: meta.mapping,
      totalRows: rows.length,
      acceptedRows: res.created,
      rejectedRows: rejected.length,
      rejected,
      summary: { libraryVersionId: versionId, library: lv.library.name, duplicateNames: res.duplicates },
      createdBy: ctx.userId,
    })
    .returning();
  await ctx.db.update(s.entityLibraryVersions).set({ source: "import", importSummary: { importId: hist.id, total: rows.length, created: res.created, rejected: rejected.length } }).where(eq(s.entityLibraryVersions.id, versionId));
  await audit(ctx, "library.import", "entity_library_version", versionId, { created: res.created, rejected: rejected.length });
  return { importId: hist.id, total: rows.length, created: res.created, rejected, duplicates: res.duplicates };
}
