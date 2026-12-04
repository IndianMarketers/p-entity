import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { DBOrTx } from "@/db";
import * as s from "@/db/schema";
import type { Ctx } from "../access";

export type ClientEntity = typeof s.clientEntities.$inferSelect;
export type Topic = typeof s.topics.$inferSelect;

/** Next sequential human-readable code (E001, P0001, ...) within a scope. */
export async function nextCodeNumber(db: DBOrTx, table: PgTable, codeCol: PgColumn, scopeCol: PgColumn, scopeVal: string, prefix: string): Promise<number> {
  const rows = (await db
    .select({ code: codeCol })
    .from(table)
    .where(eq(scopeCol, scopeVal))) as Array<{ code: string }>;
  let max = 0;
  for (const r of rows) {
    if (!r.code.startsWith(prefix)) continue;
    const n = parseInt(r.code.slice(prefix.length).replace(/\D.*$/, ""), 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return max + 1;
}

export function code(prefix: string, n: number, width: number) {
  return `${prefix}${String(n).padStart(width, "0")}`;
}

export function snapshotEntity(e: ClientEntity, attrs: string[] = []) {
  return {
    code: e.code,
    name: e.name,
    familyName: e.familyName,
    definition: e.definition,
    level: e.level,
    role: e.role,
    applicabilityType: e.applicabilityType,
    isAudienceConcept: e.isAudienceConcept,
    status: e.status,
    criticality: e.criticality,
    mergedIntoId: e.mergedIntoId,
    attributes: attrs,
  };
}

export async function entityAttributeNames(db: DBOrTx, clientEntityId: string) {
  const rows = await db
    .select({ name: s.entityAttributes.name })
    .from(s.entityAttributes)
    .where(and(eq(s.entityAttributes.clientEntityId, clientEntityId), eq(s.entityAttributes.status, "approved")));
  return rows.map((r) => r.name);
}

export async function recordEntityVersion(ctx: Ctx, entityId: string, action: string, reason = "") {
  const [e] = await ctx.db.select().from(s.clientEntities).where(eq(s.clientEntities.id, entityId)).limit(1);
  if (!e) return;
  await ctx.db.insert(s.clientEntityVersions).values({
    clientEntityId: e.id,
    version: e.version,
    action,
    snapshot: snapshotEntity(e, await entityAttributeNames(ctx.db, e.id)),
    reason,
    changedBy: ctx.userId,
  });
}

export async function approvedEntities(db: DBOrTx, clientId: string) {
  return db
    .select()
    .from(s.clientEntities)
    .where(and(eq(s.clientEntities.clientId, clientId), eq(s.clientEntities.status, "approved")))
    .orderBy(s.clientEntities.code);
}

export async function currentFramework(db: DBOrTx, clientId: string) {
  const [fw] = await db.select().from(s.decisionFrameworks).where(eq(s.decisionFrameworks.clientId, clientId)).limit(1);
  if (!fw) return { framework: null, approved: null, draft: null, versions: [] as Array<typeof s.decisionFrameworkVersions.$inferSelect> };
  const versions = await db
    .select()
    .from(s.decisionFrameworkVersions)
    .where(eq(s.decisionFrameworkVersions.frameworkId, fw.id))
    .orderBy(desc(s.decisionFrameworkVersions.version));
  return {
    framework: fw,
    approved: versions.find((v) => v.status === "approved") ?? null,
    draft: versions.find((v) => v.status === "draft") ?? null,
    versions,
  };
}

export async function variablesFor(db: DBOrTx, versionId: string) {
  return db.select().from(s.decisionVariables).where(eq(s.decisionVariables.frameworkVersionId, versionId)).orderBy(s.decisionVariables.sort, s.decisionVariables.code);
}

/** Entity catalog given to the AI: compact, ID-referenced. */
export async function entityCatalog(db: DBOrTx, clientId: string, opts: { onlyIds?: string[]; includeAttributes?: boolean } = {}) {
  let ents = await approvedEntities(db, clientId);
  if (opts.onlyIds) {
    const set = new Set(opts.onlyIds);
    ents = ents.filter((e) => set.has(e.id));
  }
  const ids = ents.map((e) => e.id);
  const attrs = ids.length && opts.includeAttributes !== false
    ? await db
        .select({ cid: s.entityAttributes.clientEntityId, name: s.entityAttributes.name })
        .from(s.entityAttributes)
        .where(and(inArray(s.entityAttributes.clientEntityId, ids), eq(s.entityAttributes.status, "approved")))
    : [];
  const aliases = ids.length
    ? await db.select({ cid: s.entityAliases.clientEntityId, alias: s.entityAliases.alias }).from(s.entityAliases).where(inArray(s.entityAliases.clientEntityId, ids))
    : [];
  const aMap = new Map<string, string[]>();
  for (const a of attrs) aMap.set(a.cid!, [...(aMap.get(a.cid!) ?? []), a.name]);
  const alMap = new Map<string, string[]>();
  for (const a of aliases) alMap.set(a.cid!, [...(alMap.get(a.cid!) ?? []), a.alias]);
  return ents.map((e) => ({
    id: e.code,
    _id: e.id,
    name: e.name,
    family: e.familyName,
    definition: e.definition,
    attributes: aMap.get(e.id) ?? [],
    aliases: alMap.get(e.id) ?? [],
    audience_concept: e.isAudienceConcept || undefined,
  }));
}

/** Maps AI-facing codes (E001) <-> internal ids for a client. Includes ALL client entities (status checked separately). */
export async function entityCodeMap(db: DBOrTx, clientId: string) {
  const rows = await db
    .select({ id: s.clientEntities.id, code: s.clientEntities.code, status: s.clientEntities.status, name: s.clientEntities.name })
    .from(s.clientEntities)
    .where(eq(s.clientEntities.clientId, clientId));
  const byCode = new Map(rows.map((r) => [r.code.toUpperCase(), r]));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const byName = new Map(rows.map((r) => [r.name.trim().toLowerCase(), r]));
  return {
    byCode,
    byId,
    byName,
    /** resolve a reference that may be a code, internal id or exact name - or a code with a label, e.g. "E003 (Risk)" / "E003 - Risk" */
    resolve(ref: string) {
      const k = (ref ?? "").trim();
      const exact = byCode.get(k.toUpperCase()) ?? byId.get(k) ?? byName.get(k.toLowerCase());
      if (exact) return exact;
      const lead = k.match(/^([A-Za-z]{1,3}\d{1,6})\b/);
      return (lead && byCode.get(lead[1].toUpperCase())) ?? null;
    },
  };
}

export async function touch(db: DBOrTx, table: PgTable & { updatedAt: PgColumn; id: PgColumn }, id: string) {
  await db.update(table).set({ updatedAt: sql`now()` } as never).where(eq(table.id, id));
}

export function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
