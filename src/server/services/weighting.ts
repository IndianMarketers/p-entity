/**
 * Decision variable frameworks (versioned, weights total exactly 100%) and the entity weighting engine.
 * All percentages are computed by deterministic application code (src/lib/calc/weighting.ts).
 */
import { and, eq, inArray } from "drizzle-orm";
import * as s from "@/db/schema";
import { audit, loadClient, type Ctx } from "../access";
import { badRequest, conflict, notFound } from "../errors";
import { approvedEntities, currentFramework, recordEntityVersion, variablesFor } from "./common";
import { calculateEntityWeight, normaliseWeights, validateFrameworkWeights, type MappingValue } from "@/lib/calc/weighting";
import { FRAMEWORK_TEMPLATES } from "@/data/framework-templates";
import { detectVariableColumns, parseYesNo } from "@/lib/import/specs";
import type { DBOrTx } from "@/db";
import { normalizeName } from "@/lib/text";

export interface VariableInput {
  id?: string;
  code: string;
  name: string;
  weight: number;
  definition?: string;
  inclusionCriteria?: string;
  exclusionCriteria?: string;
  examples?: string;
  weightReason?: string;
  sort?: number;
}

async function ensureFramework(ctx: Ctx, clientId: string) {
  const client = await loadClient(ctx, clientId, true);
  const st = await currentFramework(ctx.db, clientId);
  if (st.framework) return st.framework;
  const [fw] = await ctx.db.insert(s.decisionFrameworks).values({ clientId, name: `${client.name} decision framework` }).returning();
  return fw;
}

export async function frameworkState(ctx: Ctx, clientId: string) {
  await loadClient(ctx, clientId);
  const st = await currentFramework(ctx.db, clientId);
  const versions = [];
  for (const v of st.versions) {
    const vars = await variablesFor(ctx.db, v.id);
    versions.push({ ...v, variables: vars, validation: validateFrameworkWeights(vars.map((x) => ({ code: x.code, weight: Number(x.weight) }))) });
  }
  return { framework: st.framework, versions, approvedId: st.approved?.id ?? null, draftId: st.draft?.id ?? null };
}

async function loadVersion(ctx: Ctx, clientId: string, versionId: string) {
  const [row] = await ctx.db
    .select({ v: s.decisionFrameworkVersions, f: s.decisionFrameworks })
    .from(s.decisionFrameworkVersions)
    .innerJoin(s.decisionFrameworks, eq(s.decisionFrameworks.id, s.decisionFrameworkVersions.frameworkId))
    .where(eq(s.decisionFrameworkVersions.id, versionId))
    .limit(1);
  if (!row || row.f.clientId !== clientId) throw notFound("Framework version");
  return row.v;
}

async function loadDraft(ctx: Ctx, clientId: string, versionId: string) {
  await loadClient(ctx, clientId, true);
  const v = await loadVersion(ctx, clientId, versionId);
  if (v.status !== "draft") throw conflict("Approved framework versions are fixed. Create a new draft version to change weights.");
  return v;
}

export async function createDraftVersion(ctx: Ctx, clientId: string, opts: { fromVersionId?: string; variables?: VariableInput[]; source?: string; notes?: string }) {
  const fw = await ensureFramework(ctx, clientId);
  const st = await currentFramework(ctx.db, clientId);
  if (st.draft) throw conflict("A draft framework version already exists. Edit or delete it first.");
  const version = (st.versions[0]?.version ?? 0) + 1;
  const [v] = await ctx.db
    .insert(s.decisionFrameworkVersions)
    .values({ frameworkId: fw.id, version, status: "draft", source: opts.source ?? "manual", notes: opts.notes ?? "", basedOnVersionId: opts.fromVersionId ?? null, createdBy: ctx.userId })
    .returning();
  let vars: VariableInput[] = opts.variables ?? [];
  if (opts.fromVersionId) {
    await loadVersion(ctx, clientId, opts.fromVersionId);
    vars = (await variablesFor(ctx.db, opts.fromVersionId)).map((x) => ({
      code: x.code,
      name: x.name,
      weight: Number(x.weight),
      definition: x.definition,
      inclusionCriteria: x.inclusionCriteria,
      exclusionCriteria: x.exclusionCriteria,
      examples: x.examples,
      weightReason: x.weightReason,
      sort: x.sort,
    }));
  }
  let i = 0;
  for (const x of vars) await insertVariable(ctx.db, v.id, { ...x, sort: x.sort ?? i++ });
  await audit(ctx, "framework.draft_created", "decision_framework_version", v.id, { version, source: opts.source }, { clientId });
  return v.id;
}

async function insertVariable(db: DBOrTx, versionId: string, x: VariableInput) {
  const w = Number(x.weight);
  if (!Number.isFinite(w)) throw badRequest(`Weight for ${x.code} is not a number.`);
  await db.insert(s.decisionVariables).values({
    frameworkVersionId: versionId,
    code: x.code.trim().toUpperCase(),
    name: x.name.trim(),
    weight: w.toFixed(2),
    definition: x.definition ?? "",
    inclusionCriteria: x.inclusionCriteria ?? "",
    exclusionCriteria: x.exclusionCriteria ?? "",
    examples: x.examples ?? "",
    weightReason: x.weightReason ?? "",
    sort: x.sort ?? 0,
  });
}

export async function loadTemplate(ctx: Ctx, clientId: string, key: string) {
  const t = FRAMEWORK_TEMPLATES.find((x) => x.key === key);
  if (!t) throw notFound("Template");
  return createDraftVersion(ctx, clientId, {
    source: `template:${t.key}`,
    notes: `${t.name} (${t.status === "illustrative" ? "illustrative - requires review" : "reference model"})`,
    variables: t.variables.map((v, i) => ({ ...v, sort: i })),
  });
}

export async function upsertVariable(ctx: Ctx, clientId: string, versionId: string, x: VariableInput) {
  await loadDraft(ctx, clientId, versionId);
  if (!x.code?.trim() || !x.name?.trim()) throw badRequest("Variable code and name are required.");
  if (x.id) {
    const [cur] = await ctx.db.select().from(s.decisionVariables).where(and(eq(s.decisionVariables.id, x.id), eq(s.decisionVariables.frameworkVersionId, versionId))).limit(1);
    if (!cur) throw notFound("Variable");
    await ctx.db
      .update(s.decisionVariables)
      .set({
        code: x.code.trim().toUpperCase(),
        name: x.name.trim(),
        weight: Number(x.weight).toFixed(2),
        definition: x.definition ?? cur.definition,
        inclusionCriteria: x.inclusionCriteria ?? cur.inclusionCriteria,
        exclusionCriteria: x.exclusionCriteria ?? cur.exclusionCriteria,
        examples: x.examples ?? cur.examples,
        weightReason: x.weightReason ?? cur.weightReason,
      })
      .where(eq(s.decisionVariables.id, x.id));
  } else {
    const all = await variablesFor(ctx.db, versionId);
    if (all.some((v) => v.code === x.code.trim().toUpperCase())) throw conflict(`Variable code ${x.code} already exists.`);
    await insertVariable(ctx.db, versionId, { ...x, sort: all.length });
  }
}

export async function deleteVariable(ctx: Ctx, clientId: string, versionId: string, variableId: string) {
  await loadDraft(ctx, clientId, versionId);
  await ctx.db.delete(s.decisionVariables).where(and(eq(s.decisionVariables.id, variableId), eq(s.decisionVariables.frameworkVersionId, versionId)));
}

export async function deleteDraftVersion(ctx: Ctx, clientId: string, versionId: string) {
  await loadDraft(ctx, clientId, versionId);
  await ctx.db.delete(s.decisionFrameworkVersions).where(eq(s.decisionFrameworkVersions.id, versionId));
  await audit(ctx, "framework.draft_deleted", "decision_framework_version", versionId, {}, { clientId });
}

/** Explicit user action only. */
export async function normaliseDraft(ctx: Ctx, clientId: string, versionId: string) {
  await loadDraft(ctx, clientId, versionId);
  const vars = await variablesFor(ctx.db, versionId);
  const norm = normaliseWeights(vars.map((v) => ({ id: v.id, weight: Number(v.weight) })));
  for (const n of norm) await ctx.db.update(s.decisionVariables).set({ weight: n.weight.toFixed(2) }).where(eq(s.decisionVariables.id, n.id));
  await audit(ctx, "framework.normalised", "decision_framework_version", versionId, {}, { clientId });
}

export async function approveVersion(ctx: Ctx, clientId: string, versionId: string) {
  const v = await loadDraft(ctx, clientId, versionId);
  const vars = await variablesFor(ctx.db, versionId);
  const val = validateFrameworkWeights(vars.map((x) => ({ code: x.code, weight: Number(x.weight) })));
  if (!val.ok) throw badRequest(`Cannot approve: ${val.errors.join(" ")}`);
  const st = await currentFramework(ctx.db, clientId);
  if (st.approved) await ctx.db.update(s.decisionFrameworkVersions).set({ status: "superseded" }).where(eq(s.decisionFrameworkVersions.id, st.approved.id));
  await ctx.db.update(s.decisionFrameworkVersions).set({ status: "approved", approvedAt: new Date(), approvedBy: ctx.userId }).where(eq(s.decisionFrameworkVersions.id, versionId));
  await audit(ctx, "framework.approved", "decision_framework_version", versionId, { version: v.version, previous: st.approved?.id ?? null }, { clientId });
  return { previousApprovedId: st.approved?.id ?? null };
}

/** Explicit recalculation path after a new version: copy Yes/No decisions for matching variable codes. */
export async function carryOverMappings(ctx: Ctx, clientId: string, fromVersionId: string, toVersionId: string) {
  await loadClient(ctx, clientId, true);
  await loadVersion(ctx, clientId, fromVersionId);
  const to = await loadVersion(ctx, clientId, toVersionId);
  if (to.status !== "approved") throw badRequest("Mappings can only be carried into the approved framework version.");
  const fromVars = await variablesFor(ctx.db, fromVersionId);
  const toVars = await variablesFor(ctx.db, toVersionId);
  const codeMap = new Map(toVars.map((v) => [v.code, v.id]));
  const fromById = new Map(fromVars.map((v) => [v.id, v.code]));
  const old = await ctx.db.select().from(s.entityVariableMappings).where(eq(s.entityVariableMappings.frameworkVersionId, fromVersionId));
  let copied = 0;
  for (const m of old) {
    const target = codeMap.get(fromById.get(m.variableId) ?? "");
    if (!target || m.value === "unreviewed") continue;
    const res = await ctx.db
      .insert(s.entityVariableMappings)
      .values({ frameworkVersionId: toVersionId, clientEntityId: m.clientEntityId, variableId: target, value: m.value, reason: m.reason, source: "carried_over", userReviewed: false, updatedBy: ctx.userId })
      .onConflictDoNothing()
      .returning();
    copied += res.length;
  }
  await recalcAll(ctx.db, toVersionId);
  await audit(ctx, "weighting.carry_over", "decision_framework_version", toVersionId, { from: fromVersionId, copied }, { clientId });
  return copied;
}

/* ------------------------------- Weighting engine ------------------------------- */

export async function recalcEntity(db: DBOrTx, versionId: string, entityId: string) {
  const vars = await variablesFor(db, versionId);
  const maps = await db
    .select()
    .from(s.entityVariableMappings)
    .where(and(eq(s.entityVariableMappings.frameworkVersionId, versionId), eq(s.entityVariableMappings.clientEntityId, entityId)));
  const mm: Record<string, MappingValue> = {};
  for (const m of maps) mm[m.variableId] = m.value as MappingValue;
  const r = calculateEntityWeight(
    vars.map((v) => ({ id: v.id, code: v.code, weight: Number(v.weight) })),
    mm,
  );
  const [prev] = await db
    .select()
    .from(s.entityWeightResults)
    .where(and(eq(s.entityWeightResults.frameworkVersionId, versionId), eq(s.entityWeightResults.clientEntityId, entityId)))
    .limit(1);
  const changed = !prev || Number(prev.weightedCoverage) !== r.weightedCoverage || prev.variableCount !== r.variableCount || prev.isComplete !== r.isComplete;
  const values = {
    variableCount: r.variableCount,
    reviewedCount: r.reviewedCount,
    totalVariables: r.totalVariables,
    variableCoverage: r.variableCoverage.toFixed(2),
    weightedCoverage: r.weightedCoverage.toFixed(2),
    isComplete: r.isComplete,
    calculatedAt: new Date(),
    ...(changed ? { status: "preliminary", approvedAt: null } : {}),
  };
  await db
    .insert(s.entityWeightResults)
    .values({ frameworkVersionId: versionId, clientEntityId: entityId, ...values, status: "preliminary" })
    .onConflictDoUpdate({ target: [s.entityWeightResults.frameworkVersionId, s.entityWeightResults.clientEntityId], set: values });
  return r;
}

export async function recalcAll(db: DBOrTx, versionId: string, entityIds?: string[]) {
  let ids = entityIds;
  if (!ids) {
    const rows = await db.select({ id: s.entityVariableMappings.clientEntityId }).from(s.entityVariableMappings).where(eq(s.entityVariableMappings.frameworkVersionId, versionId));
    ids = [...new Set(rows.map((r) => r.id))];
  }
  for (const id of ids) await recalcEntity(db, versionId, id);
}

async function requireApprovedVersion(ctx: Ctx, clientId: string, versionId: string) {
  const v = await loadVersion(ctx, clientId, versionId);
  if (v.status !== "approved" && v.status !== "superseded") throw badRequest("Approve the decision framework (weights totalling 100%) before entity weighting.");
  if (v.status === "superseded") throw conflict("This framework version is superseded; its historical scores are read-only.");
  return v;
}

export async function setMappings(
  ctx: Ctx,
  clientId: string,
  versionId: string,
  changes: Array<{ entityId: string; variableId: string; value: MappingValue; reason?: string }>,
) {
  await loadClient(ctx, clientId, true);
  await requireApprovedVersion(ctx, clientId, versionId);
  const vars = new Set((await variablesFor(ctx.db, versionId)).map((v) => v.id));
  const entIds = [...new Set(changes.map((c) => c.entityId))];
  const ents = entIds.length ? await ctx.db.select().from(s.clientEntities).where(and(eq(s.clientEntities.clientId, clientId), inArray(s.clientEntities.id, entIds))) : [];
  if (ents.length !== entIds.length) throw notFound("Entity");
  for (const c of changes) {
    if (!vars.has(c.variableId)) throw badRequest("Unknown variable for this framework version.");
    if (!["yes", "no", "unreviewed"].includes(c.value)) throw badRequest("Invalid value.");
    const set = { value: c.value, userReviewed: c.value !== "unreviewed", source: "manual", updatedBy: ctx.userId, updatedAt: new Date(), ...(c.reason !== undefined ? { reason: c.reason } : {}) };
    await ctx.db
      .insert(s.entityVariableMappings)
      .values({ frameworkVersionId: versionId, clientEntityId: c.entityId, variableId: c.variableId, reason: c.reason ?? "", ...set })
      .onConflictDoUpdate({ target: [s.entityVariableMappings.frameworkVersionId, s.entityVariableMappings.clientEntityId, s.entityVariableMappings.variableId], set });
  }
  for (const id of entIds) await recalcEntity(ctx.db, versionId, id);
  await audit(ctx, "weighting.set", "entity_variable_mapping", versionId, { changes: changes.length }, { clientId });
}

/** Marks AI-suggested values as reviewed by the user (no value change). */
export async function confirmMappings(ctx: Ctx, clientId: string, versionId: string, entityIds: string[]) {
  await loadClient(ctx, clientId, true);
  await requireApprovedVersion(ctx, clientId, versionId);
  if (!entityIds.length) return 0;
  const res = await ctx.db
    .update(s.entityVariableMappings)
    .set({ userReviewed: true, updatedBy: ctx.userId, updatedAt: new Date() })
    .where(and(eq(s.entityVariableMappings.frameworkVersionId, versionId), inArray(s.entityVariableMappings.clientEntityId, entityIds)))
    .returning();
  await audit(ctx, "weighting.confirm", "entity_variable_mapping", versionId, { entities: entityIds.length }, { clientId });
  return res.length;
}

export async function approveResults(ctx: Ctx, clientId: string, versionId: string, entityIds: string[]) {
  const client = await loadClient(ctx, clientId, true);
  await requireApprovedVersion(ctx, clientId, versionId);
  if (client.entitySetStatus !== "approved") throw badRequest("Approve the client entity set before approving final weighting.");
  const results = await ctx.db
    .select()
    .from(s.entityWeightResults)
    .where(and(eq(s.entityWeightResults.frameworkVersionId, versionId), inArray(s.entityWeightResults.clientEntityId, entityIds)));
  const incomplete = results.filter((r) => !r.isComplete).length + (entityIds.length - results.length);
  if (incomplete > 0) throw badRequest(`${incomplete} selected entities still have unreviewed variables. Every variable must be Yes or No before approval.`);
  const unconfirmed = await ctx.db
    .select({ id: s.entityVariableMappings.id })
    .from(s.entityVariableMappings)
    .where(
      and(
        eq(s.entityVariableMappings.frameworkVersionId, versionId),
        inArray(s.entityVariableMappings.clientEntityId, entityIds),
        eq(s.entityVariableMappings.userReviewed, false),
      ),
    );
  if (unconfirmed.length) throw badRequest(`${unconfirmed.length} AI-suggested or carried-over values have not been reviewed. Confirm them first.`);
  await ctx.db
    .update(s.entityWeightResults)
    .set({ status: "approved", approvedAt: new Date() })
    .where(and(eq(s.entityWeightResults.frameworkVersionId, versionId), inArray(s.entityWeightResults.clientEntityId, entityIds)));
  for (const id of entityIds) await recordEntityVersion(ctx, id, "weighting_approved", `Framework version ${versionId}`);
  await audit(ctx, "weighting.approve", "entity_weight_results", versionId, { entities: entityIds.length }, { clientId });
}

export async function weightingMatrix(ctx: Ctx, clientId: string, versionId?: string) {
  await loadClient(ctx, clientId);
  const st = await currentFramework(ctx.db, clientId);
  const vid = versionId ?? st.approved?.id;
  if (!vid) return null;
  const version = await loadVersion(ctx, clientId, vid);
  const vars = await variablesFor(ctx.db, vid);
  const ents = version.status === "approved" ? await approvedEntities(ctx.db, clientId) : [];
  const maps = await ctx.db.select().from(s.entityVariableMappings).where(eq(s.entityVariableMappings.frameworkVersionId, vid));
  const results = await ctx.db.select().from(s.entityWeightResults).where(eq(s.entityWeightResults.frameworkVersionId, vid));
  // superseded versions show the entities that were scored then (history)
  let entities = ents;
  if (version.status !== "approved") {
    const ids = [...new Set(results.map((r) => r.clientEntityId))];
    entities = ids.length ? await ctx.db.select().from(s.clientEntities).where(inArray(s.clientEntities.id, ids)) : [];
  }
  const attrs = entities.length
    ? await ctx.db
        .select({ cid: s.entityAttributes.clientEntityId, name: s.entityAttributes.name })
        .from(s.entityAttributes)
        .where(and(inArray(s.entityAttributes.clientEntityId, entities.map((e) => e.id)), eq(s.entityAttributes.status, "approved")))
    : [];
  const bands = await ctx.db.select().from(s.entityPriorityBands).where(eq(s.entityPriorityBands.clientId, clientId)).orderBy(s.entityPriorityBands.sort);
  return {
    version: { ...version, variables: vars },
    bands: bands.map((b) => ({ ...b, minPct: Number(b.minPct) })),
    rows: entities.map((e) => {
      const r = results.find((x) => x.clientEntityId === e.id);
      return {
        entity: e,
        attributes: attrs.filter((a) => a.cid === e.id).map((a) => a.name),
        mappings: Object.fromEntries(
          vars.map((v) => {
            const m = maps.find((x) => x.clientEntityId === e.id && x.variableId === v.id);
            return [v.id, { value: (m?.value ?? "unreviewed") as MappingValue, reason: m?.reason ?? "", source: m?.source ?? "", userReviewed: m?.userReviewed ?? false }];
          }),
        ),
        result: r
          ? {
              variableCount: r.variableCount,
              variableCoverage: Number(r.variableCoverage),
              weightedCoverage: Number(r.weightedCoverage),
              isComplete: r.isComplete,
              status: r.status,
              reviewedCount: r.reviewedCount,
            }
          : { variableCount: 0, variableCoverage: 0, weightedCoverage: 0, isComplete: false, status: "preliminary", reviewedCount: 0 },
      };
    }),
  };
}

export async function setPriorityBands(ctx: Ctx, clientId: string, bands: Array<{ label: string; minPct: number }>) {
  await loadClient(ctx, clientId, true);
  for (const b of bands) if (!b.label.trim() || !(b.minPct >= 0 && b.minPct <= 100)) throw badRequest("Each band needs a label and a minimum between 0 and 100.");
  await ctx.db.delete(s.entityPriorityBands).where(eq(s.entityPriorityBands.clientId, clientId));
  let i = 0;
  for (const b of [...bands].sort((a, c) => c.minPct - a.minPct))
    await ctx.db.insert(s.entityPriorityBands).values({ clientId, label: b.label.trim(), minPct: b.minPct.toFixed(2), sort: i++ });
  await audit(ctx, "weighting.bands", "client", clientId, { bands }, { clientId });
}

export async function importVariables(ctx: Ctx, clientId: string, rows: Array<{ rowNumber: number; data: Record<string, string> }>, meta: { filename: string; sheet: string; mapping: Record<string, string>; markApproved?: boolean }) {
  const rejected: Array<{ row: number; reason: string; data: Record<string, unknown> }> = [];
  const vars: VariableInput[] = [];
  let i = 0;
  for (const r of rows) {
    const d = r.data;
    const w = parseFloat((d.weight ?? "").replace("%", ""));
    if (!d.name) rejected.push({ row: r.rowNumber, reason: "Missing variable name", data: d });
    else if (!Number.isFinite(w)) rejected.push({ row: r.rowNumber, reason: `Invalid weight "${d.weight}"`, data: d });
    else
      vars.push({
        code: d.code || `V${i + 1}`,
        name: d.name,
        weight: w <= 1 && rows.every((x) => parseFloat(x.data.weight ?? "0") <= 1) ? w * 100 : w,
        definition: d.definition,
        inclusionCriteria: d.inclusion,
        exclusionCriteria: d.exclusion,
        examples: d.examples,
        weightReason: d.reason,
        sort: i++,
      });
  }
  const versionId = await createDraftVersion(ctx, clientId, { variables: vars, source: "import", notes: `Imported from ${meta.filename}` });
  const val = validateFrameworkWeights(vars);
  await ctx.db.insert(s.importHistory).values({
    workspaceId: ctx.workspaceId,
    clientId,
    kind: "variables",
    filename: meta.filename,
    sheet: meta.sheet,
    columnMapping: meta.mapping,
    totalRows: rows.length,
    acceptedRows: vars.length,
    rejectedRows: rejected.length,
    rejected,
    summary: { versionId, total: val.total },
    createdBy: ctx.userId,
  });
  let approved = false;
  if (meta.markApproved && val.ok) {
    await approveVersion(ctx, clientId, versionId);
    approved = true;
  }
  return { versionId, variables: vars.length, rejected, total: val.total, valid: val.ok, errors: val.errors, approved };
}

/** Existing Yes/No matrix import into the APPROVED framework version. */
export async function importWeightings(
  ctx: Ctx,
  clientId: string,
  headers: string[],
  rows: Array<{ rowNumber: number; data: Record<string, string>; raw: Record<string, string> }>,
  meta: { filename: string; sheet: string; mapping: Record<string, string> },
) {
  await loadClient(ctx, clientId, true);
  const st = await currentFramework(ctx.db, clientId);
  if (!st.approved) throw badRequest("Approve a decision framework before importing weightings.");
  const vars = await variablesFor(ctx.db, st.approved.id);
  const varCols = detectVariableColumns(headers);
  const missingVars = vars.filter((v) => !varCols[v.code]).map((v) => v.code);
  const ents = await ctx.db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, clientId));
  const rejected: Array<{ row: number; reason: string; data: Record<string, unknown> }> = [];
  let imported = 0;
  const touched = new Set<string>();
  for (const r of rows) {
    const c = (r.data.code ?? "").toUpperCase();
    const e = ents.find((x) => (c && (x.code.toUpperCase() === c || x.originalRef.toUpperCase() === c)) || (!c && r.data.name && normalizeName(x.name) === normalizeName(r.data.name)));
    if (!e) {
      rejected.push({ row: r.rowNumber, reason: `Entity "${r.data.code || r.data.name}" not found in client set`, data: r.raw });
      continue;
    }
    if (e.status !== "approved") {
      rejected.push({ row: r.rowNumber, reason: `Entity ${e.code} is not approved (${e.status})`, data: r.raw });
      continue;
    }
    let bad = "";
    const changes: Array<{ variableId: string; value: MappingValue }> = [];
    for (const v of vars) {
      const col = varCols[v.code];
      if (!col) continue;
      const val = parseYesNo(r.raw[col]);
      if (val === null) bad = `Invalid value "${r.raw[col]}" for ${v.code}`;
      else changes.push({ variableId: v.id, value: val });
    }
    if (bad) {
      rejected.push({ row: r.rowNumber, reason: bad, data: r.raw });
      continue;
    }
    for (const ch of changes) {
      const set = { value: ch.value, source: "import", userReviewed: ch.value !== "unreviewed", reason: r.data.reason ?? "", updatedBy: ctx.userId, updatedAt: new Date() };
      await ctx.db
        .insert(s.entityVariableMappings)
        .values({ frameworkVersionId: st.approved.id, clientEntityId: e.id, variableId: ch.variableId, ...set })
        .onConflictDoUpdate({ target: [s.entityVariableMappings.frameworkVersionId, s.entityVariableMappings.clientEntityId, s.entityVariableMappings.variableId], set });
    }
    touched.add(e.id);
    imported++;
  }
  await recalcAll(ctx.db, st.approved.id, [...touched]);
  await ctx.db.insert(s.importHistory).values({
    workspaceId: ctx.workspaceId,
    clientId,
    kind: "weightings",
    filename: meta.filename,
    sheet: meta.sheet,
    columnMapping: { ...meta.mapping, ...varCols },
    totalRows: rows.length,
    acceptedRows: imported,
    rejectedRows: rejected.length,
    rejected,
    summary: { frameworkVersionId: st.approved.id, missingVariableColumns: missingVars },
    createdBy: ctx.userId,
  });
  return { imported, rejected, missingVariableColumns: missingVars, variableColumns: varCols };
}
