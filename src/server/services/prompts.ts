/**
 * Keyword & prompt bank, semantic mapping storage, new entity / attribute review queue,
 * disambiguation dictionary. Rule 5: prompt counts are descriptive only.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import { audit, loadClient, loadProject, type Ctx } from "../access";
import { badRequest, conflict, notFound } from "../errors";
import { addClientEntity, editEntity } from "./entities";
import { code, nextCodeNumber } from "./common";
import { normalizeName, normalizeText, textSimilarity } from "@/lib/text";

const PROMPT_TYPES = ["target", "generic", "unknown"];
const normType = (t?: string) => {
  const v = (t ?? "").trim().toLowerCase();
  return PROMPT_TYPES.includes(v) ? v : v ? v.slice(0, 40) : "unknown";
};

export async function importPrompts(
  ctx: Ctx,
  projectId: string,
  rows: Array<{ rowNumber: number; data: Record<string, string> }>,
  meta: { filename: string; sheet: string; mapping: Record<string, string> },
) {
  await loadProject(ctx, projectId, true);
  const max = Number(process.env.JOB_MAX_RECORDS || 0); // 0 = no limit
  if (max > 0 && rows.length > max) throw badRequest(`This file has ${rows.length} rows; the configured maximum per import is ${max}.`);
  const rejected: Array<{ row: number; reason: string; data: Record<string, unknown> }> = [];
  const valid = [];
  for (const r of rows) {
    const p = r.data.prompt ?? "";
    if (!p.trim()) rejected.push({ row: r.rowNumber, reason: "Missing prompt text", data: r.data });
    else if (p.length > 4000) rejected.push({ row: r.rowNumber, reason: "Prompt longer than 4000 characters", data: r.data });
    else valid.push(r);
  }
  const [hist] = await ctx.db
    .insert(s.importHistory)
    .values({
      workspaceId: ctx.workspaceId,
      projectId,
      kind: "prompts",
      filename: meta.filename,
      sheet: meta.sheet,
      columnMapping: meta.mapping,
      totalRows: rows.length,
      acceptedRows: valid.length,
      rejectedRows: rejected.length,
      rejected,
      createdBy: ctx.userId,
    })
    .returning();
  let n = await nextCodeNumber(ctx.db, s.prompts, s.prompts.code, s.prompts.projectId, projectId, "P");
  const inserted: string[] = [];
  const BATCH = 200;
  for (let i = 0; i < valid.length; i += BATCH) {
    const vals = valid.slice(i, i + BATCH).map((r) => ({
      projectId,
      importId: hist.id,
      code: code("P", n++, 4),
      rowNumber: r.rowNumber,
      keyword: r.data.keyword ?? "",
      // exact wording preserved: no trimming beyond the parser's cell trim
      promptText: r.data.prompt,
      location: r.data.location ?? "",
      promptType: normType(r.data.promptType),
      source: r.data.source ?? "",
      targetUrl: r.data.targetUrl ?? "",
      persona: r.data.persona ?? "",
      notes: r.data.notes ?? "",
      normalized: normalizeText(r.data.prompt),
    }));
    const res = await ctx.db.insert(s.prompts).values(vals).returning({ id: s.prompts.id });
    inserted.push(...res.map((x) => x.id));
  }
  const dup = await detectDuplicates(ctx, projectId);
  await ctx.db.update(s.importHistory).set({ summary: { inserted: inserted.length, ...dup } }).where(eq(s.importHistory.id, hist.id));
  await audit(ctx, "prompts.import", "import", hist.id, { inserted: inserted.length, rejected: rejected.length }, { projectId });
  return { importId: hist.id, total: rows.length, inserted: inserted.length, rejected, ...dup };
}

/** Flags exact duplicates (same normalized text) and potentially overlapping prompts (lexical similarity). Never deletes. */
export async function detectDuplicates(ctx: Ctx, projectId: string, overlapThreshold = 0.8) {
  const ps = await ctx.db.select().from(s.prompts).where(eq(s.prompts.projectId, projectId)).orderBy(s.prompts.code);
  const firstByNorm = new Map<string, (typeof ps)[number]>();
  let exact = 0;
  for (const p of ps) {
    const f = firstByNorm.get(p.normalized);
    if (!f) {
      firstByNorm.set(p.normalized, p);
      continue;
    }
    if (p.duplicateStatus === "none") {
      await ctx.db.update(s.prompts).set({ duplicateStatus: "exact_duplicate", duplicateOfId: f.id }).where(eq(s.prompts.id, p.id));
      await ctx.db.insert(s.promptDuplicateCandidates).values({ projectId, promptId: p.id, otherPromptId: f.id, kind: "exact", similarity: 1 }).onConflictDoNothing();
      exact++;
    }
  }
  // overlap: compare unique prompts; bucket by first significant token to stay sub-quadratic for 2k rows
  const uniques = [...firstByNorm.values()];
  let overlap = 0;
  if (uniques.length <= 4000) {
    for (let i = 0; i < uniques.length; i++) {
      for (let j = i + 1; j < uniques.length; j++) {
        const a = uniques[i],
          b = uniques[j];
        if (Math.abs(a.normalized.length - b.normalized.length) > Math.max(a.normalized.length, b.normalized.length) * 0.5) continue;
        const sim = textSimilarity(a.promptText, b.promptText);
        if (sim >= overlapThreshold && sim < 1) {
          const res = await ctx.db
            .insert(s.promptDuplicateCandidates)
            .values({ projectId, promptId: b.id, otherPromptId: a.id, kind: "overlap", similarity: sim })
            .onConflictDoNothing()
            .returning();
          if (res.length) {
            overlap++;
            if (b.duplicateStatus === "none") await ctx.db.update(s.prompts).set({ duplicateStatus: "potential_overlap", duplicateOfId: a.id }).where(eq(s.prompts.id, b.id));
          }
        }
      }
    }
  }
  return { exactDuplicates: exact, potentialOverlaps: overlap };
}

export async function addPrompt(ctx: Ctx, projectId: string, input: { keyword?: string; prompt: string; location?: string; promptType?: string; notes?: string; targetUrl?: string; persona?: string; source?: string }) {
  await loadProject(ctx, projectId, true);
  if (!input.prompt?.trim()) throw badRequest("Prompt text is required.");
  const n = await nextCodeNumber(ctx.db, s.prompts, s.prompts.code, s.prompts.projectId, projectId, "P");
  const [p] = await ctx.db
    .insert(s.prompts)
    .values({
      projectId,
      code: code("P", n, 4),
      keyword: input.keyword ?? "",
      promptText: input.prompt,
      location: input.location ?? "",
      promptType: normType(input.promptType),
      notes: input.notes ?? "",
      targetUrl: input.targetUrl ?? "",
      persona: input.persona ?? "",
      source: input.source ?? "manual",
      normalized: normalizeText(input.prompt),
    })
    .returning();
  await detectDuplicates(ctx, projectId);
  return p.id;
}

export async function updatePromptMeta(ctx: Ctx, projectId: string, promptId: string, patch: { keyword?: string; location?: string; promptType?: string; notes?: string; targetUrl?: string; persona?: string }) {
  await loadProject(ctx, projectId, true);
  // exact prompt text is intentionally NOT editable (preserve original wording)
  await ctx.db
    .update(s.prompts)
    .set({ ...patch, promptType: patch.promptType ? normType(patch.promptType) : undefined })
    .where(and(eq(s.prompts.id, promptId), eq(s.prompts.projectId, projectId)));
}

/** User-controlled deduplication: keep (clear flag) or exclude from processing (row retained). */
export async function resolveDuplicate(ctx: Ctx, projectId: string, promptIds: string[], action: "keep" | "exclude" | "reset") {
  await loadProject(ctx, projectId, true);
  if (!promptIds.length) return;
  const status = action === "keep" ? "kept" : action === "exclude" ? "excluded" : "none";
  await ctx.db.update(s.prompts).set({ duplicateStatus: status }).where(and(eq(s.prompts.projectId, projectId), inArray(s.prompts.id, promptIds)));
  await ctx.db
    .update(s.promptDuplicateCandidates)
    .set({ status: action === "keep" ? "keep_both" : action === "exclude" ? "excluded_duplicate" : "pending" })
    .where(and(eq(s.promptDuplicateCandidates.projectId, projectId), inArray(s.promptDuplicateCandidates.promptId, promptIds)));
  await audit(ctx, `prompts.duplicate_${action}`, "prompt", promptIds.join(","), { count: promptIds.length }, { projectId });
}

export async function listPrompts(ctx: Ctx, projectId: string) {
  const { client } = await loadProject(ctx, projectId);
  const ps = await ctx.db.select().from(s.prompts).where(eq(s.prompts.projectId, projectId)).orderBy(s.prompts.code);
  const ids = ps.map((p) => p.id);
  const ents = await ctx.db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, client.id));
  const entMap = new Map(ents.map((e) => [e.id, e]));
  const pem = ids.length ? await ctx.db.select().from(s.promptEntityMappings).where(inArray(s.promptEntityMappings.promptId, ids)) : [];
  const pam = ids.length ? await ctx.db.select().from(s.promptAttributeMappings).where(inArray(s.promptAttributeMappings.promptId, ids)) : [];
  const pct = ids.length ? await ctx.db.select().from(s.promptContextTerms).where(inArray(s.promptContextTerms.promptId, ids)) : [];
  const ncp = ids.length
    ? await ctx.db
        .select({ promptId: s.newEntityCandidatePrompts.promptId, name: s.newEntityCandidates.name, status: s.newEntityCandidates.status, id: s.newEntityCandidates.id })
        .from(s.newEntityCandidatePrompts)
        .innerJoin(s.newEntityCandidates, eq(s.newEntityCandidates.id, s.newEntityCandidatePrompts.candidateId))
        .where(inArray(s.newEntityCandidatePrompts.promptId, ids))
    : [];
  const byCode = new Map(ps.map((p) => [p.id, p.code]));
  return ps.map((p) => ({
    ...p,
    duplicateOfCode: p.duplicateOfId ? byCode.get(p.duplicateOfId) ?? "" : "",
    entities: pem
      .filter((m) => m.promptId === p.id)
      .map((m) => ({ id: m.clientEntityId, code: entMap.get(m.clientEntityId)?.code ?? "", name: entMap.get(m.clientEntityId)?.name ?? "?", status: entMap.get(m.clientEntityId)?.status ?? "", reasoning: m.reasoning, source: m.source })),
    attributes: pam.filter((m) => m.promptId === p.id).map((m) => ({ id: m.id, name: m.attributeName, isNew: m.isNew, entityCode: m.clientEntityId ? entMap.get(m.clientEntityId)?.code ?? "" : "" })),
    contextTerms: pct.filter((m) => m.promptId === p.id).map((m) => ({ term: m.term, kind: m.kind })),
    newEntities: ncp.filter((m) => m.promptId === p.id).map((m) => ({ id: m.id, name: m.name, status: m.status })),
  }));
}

/** Manual mapping edits by the user. */
export async function setPromptEntities(ctx: Ctx, projectId: string, promptId: string, entityIds: string[], status?: string) {
  const { client } = await loadProject(ctx, projectId, true);
  const [p] = await ctx.db.select().from(s.prompts).where(and(eq(s.prompts.id, promptId), eq(s.prompts.projectId, projectId))).limit(1);
  if (!p) throw notFound("Prompt");
  if (entityIds.length) {
    const ents = await ctx.db.select().from(s.clientEntities).where(and(eq(s.clientEntities.clientId, client.id), inArray(s.clientEntities.id, entityIds)));
    if (ents.length !== entityIds.length) throw badRequest("Unknown entity.");
    if (ents.some((e) => e.status !== "approved")) throw badRequest("Prompts can only be mapped to approved entities.");
  }
  await ctx.db.delete(s.promptEntityMappings).where(eq(s.promptEntityMappings.promptId, promptId));
  for (const id of entityIds) await ctx.db.insert(s.promptEntityMappings).values({ promptId, clientEntityId: id, source: "manual", reviewStatus: "reviewed", reasoning: "Set manually" });
  const newStatus = status ?? (entityIds.length ? "mapped" : p.mappingStatus === "mapped" ? "unmapped" : p.mappingStatus);
  await ctx.db.update(s.prompts).set({ mappingStatus: newStatus, mappingSource: "manual", reviewStatus: "reviewed" }).where(eq(s.prompts.id, promptId));
  await audit(ctx, "prompts.map_manual", "prompt", promptId, { entityIds, status: newStatus }, { projectId });
}

export async function markPromptsReviewed(ctx: Ctx, projectId: string, promptIds: string[]) {
  await loadProject(ctx, projectId, true);
  if (!promptIds.length) return;
  await ctx.db.update(s.prompts).set({ reviewStatus: "reviewed" }).where(and(eq(s.prompts.projectId, projectId), inArray(s.prompts.id, promptIds)));
  await ctx.db.update(s.promptEntityMappings).set({ reviewStatus: "reviewed" }).where(inArray(s.promptEntityMappings.promptId, promptIds));
}

/* ---------------------------- Disambiguation dictionary ---------------------------- */

export async function listDisambiguation(ctx: Ctx, clientId: string) {
  await loadClient(ctx, clientId);
  return ctx.db.select().from(s.disambiguationTerms).where(eq(s.disambiguationTerms.clientId, clientId)).orderBy(s.disambiguationTerms.term);
}

export async function upsertDisambiguation(ctx: Ctx, clientId: string, input: { term: string; treatment: string; mappedClientEntityId?: string | null; note?: string }) {
  await loadClient(ctx, clientId, true);
  if (!input.term.trim()) throw badRequest("Term is required.");
  if (!["exclude", "project_name", "map_to_entity"].includes(input.treatment)) throw badRequest("Invalid treatment.");
  const set = { treatment: input.treatment, mappedClientEntityId: input.mappedClientEntityId || null, note: input.note ?? "" };
  await ctx.db
    .insert(s.disambiguationTerms)
    .values({ clientId, term: input.term.trim(), ...set })
    .onConflictDoUpdate({ target: [s.disambiguationTerms.clientId, s.disambiguationTerms.term], set });
  await audit(ctx, "disambiguation.upsert", "disambiguation_term", input.term, set, { clientId });
}

export async function deleteDisambiguation(ctx: Ctx, clientId: string, id: string) {
  await loadClient(ctx, clientId, true);
  await ctx.db.delete(s.disambiguationTerms).where(and(eq(s.disambiguationTerms.id, id), eq(s.disambiguationTerms.clientId, clientId)));
}

/* ------------------------------ New entity review queue ------------------------------ */

export async function listCandidates(ctx: Ctx, clientId: string, projectId?: string) {
  await loadClient(ctx, clientId);
  const where = projectId ? and(eq(s.newEntityCandidates.clientId, clientId), eq(s.newEntityCandidates.projectId, projectId)) : eq(s.newEntityCandidates.clientId, clientId);
  const cands = await ctx.db.select().from(s.newEntityCandidates).where(where).orderBy(s.newEntityCandidates.name);
  const ids = cands.map((c) => c.id);
  const links = ids.length
    ? await ctx.db
        .select({ cid: s.newEntityCandidatePrompts.candidateId, code: s.prompts.code, text: s.prompts.promptText, pid: s.prompts.id })
        .from(s.newEntityCandidatePrompts)
        .innerJoin(s.prompts, eq(s.prompts.id, s.newEntityCandidatePrompts.promptId))
        .where(inArray(s.newEntityCandidatePrompts.candidateId, ids))
    : [];
  const ents = await ctx.db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, clientId));
  const entById = new Map(ents.map((e) => [e.id, e]));
  return cands.map((c) => ({
    ...c,
    prompts: links.filter((l) => l.cid === c.id).map((l) => ({ id: l.pid, code: l.code, text: l.text })),
    relatedEntities: c.relatedEntityIds.map((id) => entById.get(id)).filter(Boolean).map((e) => ({ id: e!.id, code: e!.code, name: e!.name })),
    previouslyExcluded: c.previouslyExcludedEntityId ? entById.get(c.previouslyExcludedEntityId) ?? null : null,
    resolvedEntity: c.resolvedEntityId ? entById.get(c.resolvedEntityId) ?? null : null,
  }));
}

export async function upsertCandidate(
  ctx: Ctx,
  clientId: string,
  projectId: string | null,
  input: { name: string; definition?: string; familyName?: string; attributes?: string[]; relatedEntityIds?: string[]; reasonDistinct?: string; source?: string; promptIds?: string[] },
) {
  const nn = normalizeName(input.name);
  if (!nn) return null;
  const ents = await ctx.db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, clientId));
  const same = ents.find((e) => normalizeName(e.name) === nn);
  const similar = ents.filter((e) => e.status !== "merged" && textSimilarity(e.name, input.name) >= 0.5 && normalizeName(e.name) !== nn);
  const dupWarning = same
    ? `Same name as existing entity ${same.code} (${same.status}).`
    : similar.length
      ? `Similar to ${similar.slice(0, 3).map((e) => `${e.code} ${e.name}`).join(", ")}.`
      : "";
  const prevExcluded = same && (same.status === "excluded" || same.status === "rejected") ? same.id : null;
  const [existing] = await ctx.db.select().from(s.newEntityCandidates).where(and(eq(s.newEntityCandidates.clientId, clientId), eq(s.newEntityCandidates.normalizedName, nn))).limit(1);
  let id: string;
  if (existing) {
    id = existing.id;
    const attrs = [...new Set([...existing.suggestedAttributes, ...(input.attributes ?? [])])];
    const related = [...new Set([...existing.relatedEntityIds, ...(input.relatedEntityIds ?? [])])];
    await ctx.db
      .update(s.newEntityCandidates)
      .set({
        suggestedAttributes: attrs,
        relatedEntityIds: related,
        definition: existing.definition || input.definition || "",
        familyName: existing.familyName || input.familyName || "",
        reasonDistinct: existing.reasonDistinct || input.reasonDistinct || "",
        duplicateWarning: dupWarning,
        previouslyExcludedEntityId: prevExcluded,
      })
      .where(eq(s.newEntityCandidates.id, id));
  } else {
    const [row] = await ctx.db
      .insert(s.newEntityCandidates)
      .values({
        clientId,
        projectId,
        name: input.name.trim(),
        normalizedName: nn,
        definition: input.definition ?? "",
        familyName: input.familyName ?? "",
        suggestedAttributes: input.attributes ?? [],
        relatedEntityIds: input.relatedEntityIds ?? [],
        reasonDistinct: input.reasonDistinct ?? "",
        duplicateWarning: dupWarning,
        previouslyExcludedEntityId: prevExcluded,
        source: input.source ?? "prompt_discovery",
      })
      .returning();
    id = row.id;
  }
  for (const pid of input.promptIds ?? []) await ctx.db.insert(s.newEntityCandidatePrompts).values({ candidateId: id, promptId: pid }).onConflictDoNothing();
  return id;
}

export async function resolveCandidate(
  ctx: Ctx,
  clientId: string,
  candidateId: string,
  action: "approve_entity" | "map_existing" | "approve_attribute" | "contextual_instance" | "reject" | "reopen",
  opts: { targetEntityId?: string; name?: string; definition?: string; familyName?: string; attributes?: string[]; note?: string; projectId?: string } = {},
) {
  await loadClient(ctx, clientId, true);
  const [c] = await ctx.db.select().from(s.newEntityCandidates).where(and(eq(s.newEntityCandidates.id, candidateId), eq(s.newEntityCandidates.clientId, clientId))).limit(1);
  if (!c) throw notFound("Candidate");
  if (c.status !== "pending" && c.status !== "regenerate_requested" && action !== "reopen") throw conflict("This candidate has already been resolved. Reopen it first.");
  const links = await ctx.db.select().from(s.newEntityCandidatePrompts).where(eq(s.newEntityCandidatePrompts.candidateId, candidateId));
  const promptIds = links.map((l) => l.promptId);
  let resolvedEntityId: string | null = null;
  let status: string = c.status;
  const loadTarget = async () => {
    if (!opts.targetEntityId) throw badRequest("Choose an existing entity.");
    const [t] = await ctx.db.select().from(s.clientEntities).where(and(eq(s.clientEntities.id, opts.targetEntityId), eq(s.clientEntities.clientId, clientId))).limit(1);
    if (!t) throw notFound("Entity");
    if (t.status !== "approved") throw badRequest("Target entity must be approved.");
    return t;
  };
  switch (action) {
    case "approve_entity": {
      // added as an APPROVED generic entity with traceability; it must then be weighted (requires review)
      const res = await addClientEntity(
        ctx,
        clientId,
        {
          name: opts.name ?? c.name,
          definition: opts.definition ?? c.definition,
          familyName: opts.familyName ?? c.familyName,
          attributes: opts.attributes ?? c.suggestedAttributes,
          source: "prompt_discovery",
          sourceRefs: [`candidate:${c.id}`, ...promptIds.map((p) => `prompt:${p}`)],
        },
        "approved",
      );
      resolvedEntityId = res.id;
      status = "approved_entity";
      for (const pid of promptIds)
        await ctx.db.insert(s.promptEntityMappings).values({ promptId: pid, clientEntityId: res.id, source: "new_entity_review", reasoning: `New entity approved from candidate "${c.name}"` }).onConflictDoNothing();
      break;
    }
    case "map_existing": {
      const t = await loadTarget();
      resolvedEntityId = t.id;
      status = "mapped_existing";
      const aliases = await ctx.db.select().from(s.entityAliases).where(eq(s.entityAliases.clientEntityId, t.id));
      if (!aliases.some((a) => normalizeName(a.alias) === c.normalizedName) && normalizeName(t.name) !== c.normalizedName)
        await ctx.db.insert(s.entityAliases).values({ clientEntityId: t.id, alias: c.name });
      for (const pid of promptIds)
        await ctx.db.insert(s.promptEntityMappings).values({ promptId: pid, clientEntityId: t.id, source: "new_entity_review", reasoning: `Candidate "${c.name}" mapped to existing entity` }).onConflictDoNothing();
      break;
    }
    case "approve_attribute": {
      const t = await loadTarget();
      resolvedEntityId = t.id;
      status = "approved_attribute";
      const attrs = await ctx.db.select().from(s.entityAttributes).where(eq(s.entityAttributes.clientEntityId, t.id));
      if (!attrs.some((a) => normalizeName(a.name) === c.normalizedName))
        await editEntity(ctx, clientId, t.id, { attributes: [...attrs.filter((a) => a.status === "approved").map((a) => a.name), opts.name ?? c.name] }, `Attribute added from candidate "${c.name}"`);
      for (const pid of promptIds) {
        await ctx.db.insert(s.promptEntityMappings).values({ promptId: pid, clientEntityId: t.id, source: "new_entity_review", reasoning: "Candidate approved as attribute" }).onConflictDoNothing();
        await ctx.db.insert(s.promptAttributeMappings).values({ promptId: pid, clientEntityId: t.id, attributeName: opts.name ?? c.name, isNew: true, source: "new_entity_review" });
      }
      break;
    }
    case "contextual_instance": {
      const t = await loadTarget();
      const projectId = opts.projectId ?? c.projectId;
      if (!projectId) throw badRequest("A project is required to create a contextual instance.");
      await loadProject(ctx, projectId, true);
      const n = await nextCodeNumber(ctx.db, s.contextInstances, s.contextInstances.code, s.contextInstances.projectId, projectId, "C");
      await ctx.db.insert(s.contextInstances).values({
        projectId,
        code: code("C", n, 3),
        clientEntityId: t.id,
        name: opts.name ?? c.name,
        contextType: "custom",
        attributes: c.suggestedAttributes,
        source: "prompt_discovery",
        verificationStatus: "requires_verification",
        notes: `From new entity candidate. ${opts.note ?? ""}`.trim(),
      });
      resolvedEntityId = t.id;
      status = "contextual_instance";
      break;
    }
    case "reject":
      status = "rejected";
      break;
    case "reopen":
      status = "pending";
      break;
  }
  await ctx.db
    .update(s.newEntityCandidates)
    .set({ status, resolvedEntityId: action === "reopen" ? null : resolvedEntityId, resolutionNote: opts.note ?? "", resolvedAt: action === "reopen" ? null : new Date(), resolvedBy: ctx.userId })
    .where(eq(s.newEntityCandidates.id, candidateId));
  // Prompt status refresh
  for (const pid of promptIds) await refreshPromptStatus(ctx, pid);
  await audit(ctx, `candidate.${action}`, "new_entity_candidate", candidateId, { name: c.name, resolvedEntityId }, { clientId });
  return { status, resolvedEntityId };
}

export async function editCandidate(ctx: Ctx, clientId: string, candidateId: string, patch: { name?: string; definition?: string; familyName?: string; attributes?: string[] }) {
  await loadClient(ctx, clientId, true);
  const set: Partial<typeof s.newEntityCandidates.$inferInsert> = {};
  if (patch.name !== undefined) {
    set.name = patch.name.trim();
    set.normalizedName = normalizeName(patch.name);
  }
  if (patch.definition !== undefined) set.definition = patch.definition;
  if (patch.familyName !== undefined) set.familyName = patch.familyName;
  if (patch.attributes !== undefined) set.suggestedAttributes = patch.attributes;
  try {
    await ctx.db.update(s.newEntityCandidates).set(set).where(and(eq(s.newEntityCandidates.id, candidateId), eq(s.newEntityCandidates.clientId, clientId)));
  } catch {
    throw conflict("Another candidate already has that name.");
  }
}

export async function refreshPromptStatus(ctx: Ctx, promptId: string) {
  const [p] = await ctx.db.select().from(s.prompts).where(eq(s.prompts.id, promptId)).limit(1);
  if (!p || p.mappingStatus === "requires_previous_context" || p.mappingStatus === "ambiguous") return;
  const [{ n }] = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(s.promptEntityMappings).where(eq(s.promptEntityMappings.promptId, promptId));
  const pending = await ctx.db
    .select({ id: s.newEntityCandidates.id })
    .from(s.newEntityCandidatePrompts)
    .innerJoin(s.newEntityCandidates, eq(s.newEntityCandidates.id, s.newEntityCandidatePrompts.candidateId))
    .where(and(eq(s.newEntityCandidatePrompts.promptId, promptId), eq(s.newEntityCandidates.status, "pending")));
  const status = n > 0 ? (pending.length ? "mapped_with_new" : "mapped") : pending.length ? "new_entity_only" : p.mappingStatus === "unmapped" ? "unmapped" : "no_relevant_entity";
  await ctx.db.update(s.prompts).set({ mappingStatus: status }).where(eq(s.prompts.id, promptId));
}

export async function listAttributeCandidates(ctx: Ctx, clientId: string) {
  await loadClient(ctx, clientId);
  const rows = await ctx.db
    .select({ a: s.newAttributeCandidates, entityName: s.clientEntities.name, entityCode: s.clientEntities.code })
    .from(s.newAttributeCandidates)
    .leftJoin(s.clientEntities, eq(s.clientEntities.id, s.newAttributeCandidates.clientEntityId))
    .where(eq(s.newAttributeCandidates.clientId, clientId))
    .orderBy(s.newAttributeCandidates.name);
  return rows.map((r) => ({ ...r.a, entityName: r.entityName, entityCode: r.entityCode }));
}

export async function resolveAttributeCandidate(ctx: Ctx, clientId: string, id: string, decision: "approve" | "reject") {
  await loadClient(ctx, clientId, true);
  const [a] = await ctx.db.select().from(s.newAttributeCandidates).where(and(eq(s.newAttributeCandidates.id, id), eq(s.newAttributeCandidates.clientId, clientId))).limit(1);
  if (!a) throw notFound("Attribute candidate");
  if (decision === "approve") {
    if (!a.clientEntityId) throw badRequest("This attribute is not linked to an entity; use the entity editor to add it.");
    const attrs = await ctx.db.select().from(s.entityAttributes).where(eq(s.entityAttributes.clientEntityId, a.clientEntityId));
    if (!attrs.some((x) => normalizeName(x.name) === a.normalizedName))
      await editEntity(ctx, clientId, a.clientEntityId, { attributes: [...attrs.filter((x) => x.status === "approved").map((x) => x.name), a.name] }, "Attribute discovered from prompts");
  }
  await ctx.db.update(s.newAttributeCandidates).set({ status: decision === "approve" ? "approved" : "rejected" }).where(eq(s.newAttributeCandidates.id, id));
}

export async function promptSummary(ctx: Ctx, projectId: string) {
  const { client } = await loadProject(ctx, projectId);
  const ps = await ctx.db.select({ id: s.prompts.id, st: s.prompts.mappingStatus, dup: s.prompts.duplicateStatus }).from(s.prompts).where(eq(s.prompts.projectId, projectId));
  const cands = await ctx.db.select().from(s.newEntityCandidates).where(and(eq(s.newEntityCandidates.clientId, client.id), eq(s.newEntityCandidates.projectId, projectId)));
  const attrs = await ctx.db.select().from(s.newAttributeCandidates).where(and(eq(s.newAttributeCandidates.clientId, client.id), eq(s.newAttributeCandidates.projectId, projectId)));
  const ids = ps.map((p) => p.id);
  const pem = ids.length ? await ctx.db.select({ e: s.promptEntityMappings.clientEntityId }).from(s.promptEntityMappings).where(inArray(s.promptEntityMappings.promptId, ids)) : [];
  const approved = await ctx.db.select({ id: s.clientEntities.id }).from(s.clientEntities).where(and(eq(s.clientEntities.clientId, client.id), eq(s.clientEntities.status, "approved")));
  const approvedSet = new Set(approved.map((a) => a.id));
  const covered = new Set(pem.map((x) => x.e).filter((e) => approvedSet.has(e)));
  const count = (f: (x: (typeof ps)[number]) => boolean) => ps.filter(f).length;
  const contextual = count((p) => p.st === "requires_previous_context");
  const ambiguous = count((p) => p.st === "ambiguous");
  const mapped = count((p) => p.st === "mapped" || p.st === "mapped_with_new");
  const identifiable = ps.length - contextual - ambiguous - count((p) => p.dup === "excluded");
  return {
    total: ps.length,
    mapped,
    unmapped: count((p) => p.st === "unmapped"),
    withNewEntityCandidates: count((p) => p.st === "mapped_with_new" || p.st === "new_entity_only"),
    distinctNewEntityCandidates: cands.length,
    pendingNewEntityCandidates: cands.filter((c) => c.status === "pending").length,
    newAttributes: attrs.length,
    requiresPreviousContext: contextual,
    ambiguous,
    noRelevantEntity: count((p) => p.st === "no_relevant_entity"),
    failed: count((p) => p.st === "failed"),
    exactDuplicates: count((p) => p.dup === "exact_duplicate"),
    potentialOverlaps: count((p) => p.dup === "potential_overlap"),
    excludedDuplicates: count((p) => p.dup === "excluded"),
    identifiable,
    promptMappingCoverage: identifiable > 0 ? Math.round((mapped / identifiable) * 10000) / 100 : 0,
    existingEntityCoverage: approvedSet.size ? Math.round((covered.size / approvedSet.size) * 10000) / 100 : 0,
    entitiesReferenced: covered.size,
    approvedEntities: approvedSet.size,
  };
}
