/**
 * Per-operation input builders and validated appliers.
 * - The AI only sees compact, ID-referenced data (entity codes like E001, prompt codes like P0001).
 * - Every ID in the output is resolved and validated server-side; unknown IDs are rejected and logged.
 * - Appliers never overwrite user-reviewed or approved data (Rule 7).
 */
import { and, asc, desc, eq, inArray, isNull, ne, notInArray, sql } from "drizzle-orm";
import type { z } from "zod";
import * as s from "@/db/schema";
import type { Ctx } from "../access";
import { badRequest } from "../errors";
import { loadClient, loadProject } from "../access";
import type { OperationId } from "@/lib/ai/operations";
import * as ops from "@/lib/ai/operations";
import { approvedEntities, currentFramework, entityCatalog, entityCodeMap, variablesFor } from "../services/common";
import { saveProfileDraft, approvedProfile } from "../services/clients";
import { addMasterEntities, getOrCreateFamily, loadLibraryVersion, requireDraft } from "../services/libraries";
import { createDraftVersion, recalcEntity } from "../services/weighting";
import { upsertCandidate, refreshPromptStatus } from "../services/prompts";
import { addClientEntity } from "../services/entities";
import { setApplicability, upsertInstance, addSource, linkSource } from "../services/context";
import { createRelationship } from "../services/relationships";
import { createTopic, supersedeCandidates, addTopicGroup, ACTIVE_EXCLUDED } from "../services/topics";
import { normalizeName, textSimilarity } from "@/lib/text";

export interface JobInfo {
  id: string;
  workspaceId: string;
  clientId: string | null;
  projectId: string | null;
  operation: string;
  mode: string;
  params: Record<string, unknown>;
}

export interface BuiltInput {
  sections: Array<[string, unknown]>;
  extra?: string;
  grounding?: boolean;
  maxOutputTokens?: number;
}

export interface ApplyMeta {
  source: "ai" | "manual_ai_import";
  groundingSources?: Array<{ url: string; title: string }>;
}

export interface ApplyResult {
  ok: number;
  failed: number;
  messages: string[];
}

export interface Handler {
  scope: "client" | "project" | "library";
  /** Natural ordering of all eligible records, filtered by mode. */
  listRecords(ctx: Ctx, job: JobInfo): Promise<string[]>;
  buildInput(ctx: Ctx, job: JobInfo, recordIds: string[]): Promise<BuiltInput>;
  apply(ctx: Ctx, job: JobInfo, output: unknown, recordIds: string[], meta: ApplyMeta): Promise<ApplyResult>;
}

const selectedOr = (job: JobInfo, all: string[]) => {
  const sel = (job.params.recordIds as string[] | undefined) ?? null;
  if ((job.mode === "selected" || job.mode === "regenerate_selected" || job.mode === "retry_failed") && sel) {
    const set = new Set(sel);
    return all.filter((x) => set.has(x));
  }
  return all;
};

async function projectContextSummary(ctx: Ctx, projectId: string) {
  const { project, client } = await loadProject(ctx, projectId);
  const pages = await ctx.db.select().from(s.targetPages).where(eq(s.targetPages.projectId, projectId));
  const industry = client.industryId ? (await ctx.db.select().from(s.industries).where(eq(s.industries.id, client.industryId)))[0] : null;
  return {
    project,
    client,
    industry,
    summary: {
      client: client.name,
      industry: industry?.name ?? client.industryLabel,
      primary_offerings: client.primaryOfferings,
      content_restrictions: client.contentRestrictions,
      excluded_offerings: client.excludedOfferings,
      project: project.name,
      project_type: project.projectType,
      geographic: project.isGeographic,
      country: project.country,
      state: project.state,
      city: project.city,
      locality: project.locality,
      product_category: project.productCategory,
      service_category: project.serviceCategory,
      audience: project.audienceType,
      use_case: project.useCase,
      description: project.description,
      business_priorities: project.businessPriorities || client.businessPriorities,
      target_pages: pages.map((p) => ({ url: p.url, type: p.pageType, label: p.label })),
    },
  };
}

function validate<T>(schema: z.ZodType<T>, output: unknown): T {
  const r = schema.safeParse(output);
  if (!r.success) throw badRequest(`AI output failed schema validation: ${r.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return r.data;
}

/* ============================== handlers ============================== */

const businessContext: Handler = {
  scope: "client",
  async listRecords(_ctx, job) {
    return [job.clientId!];
  },
  async buildInput(ctx, job) {
    const client = await loadClient(ctx, job.clientId!);
    const docs = await ctx.db.select().from(s.clientDocuments).where(eq(s.clientDocuments.clientId, client.id)).orderBy(desc(s.clientDocuments.createdAt));
    let budget = 40000;
    const docSections = docs
      .map((d) => {
        const take = Math.min(budget, 15000, d.textContent.length);
        budget -= take;
        return take > 0 ? { file: d.filename, kind: d.kind, source_url: d.sourceUrl ?? "", text: d.textContent.slice(0, take) } : null;
      })
      .filter(Boolean);
    const { id: _i, workspaceId: _w, createdBy: _c, createdAt: _a, updatedAt: _u, baseLibraryVersionId: _b, ...form } = client;
    return { sections: [["client_form", form], ["supporting_documents", docSections]] };
  },
  async apply(ctx, job, output, _ids, meta) {
    const v = validate(ops.businessContextOut, output);
    await saveProfileDraft(ctx, job.clientId!, { ...v.profile, requires_review: v.requires_review }, meta.source);
    return { ok: 1, failed: 0, messages: [] };
  },
};

const entityFamilies: Handler = {
  scope: "library",
  async listRecords(_ctx, job) {
    return [String(job.params.libraryVersionId)];
  },
  async buildInput(ctx, job) {
    const lv = await loadLibraryVersion(ctx, String(job.params.libraryVersionId));
    const ind = (await ctx.db.select().from(s.industries).where(eq(s.industries.id, lv.library.industryId)))[0];
    const fams = await ctx.db.select().from(s.entityFamilies).where(eq(s.entityFamilies.libraryVersionId, lv.version.id));
    return {
      sections: [
        ["industry", { name: ind?.name, description: ind?.description, restrictions: ind?.restrictions, library: lv.library.name, library_description: lv.library.description }],
        ["existing_families", fams.map((f) => f.name)],
        ["user_notes", String(job.params.notes ?? "")],
      ],
    };
  },
  async apply(ctx, job, output) {
    const v = validate(ops.entityFamiliesOut, output);
    const vid = String(job.params.libraryVersionId);
    await requireDraft(ctx, vid);
    for (const f of v.families) await getOrCreateFamily(ctx, vid, f.name, f.description);
    return { ok: v.families.length, failed: 0, messages: [] };
  },
};

/** Library mode: adds draft master entities. Client mode (job.clientId): proposes client-specific additions as candidates. */
const entityLibrary: Handler = {
  scope: "library",
  async listRecords(ctx, job) {
    if (job.clientId) {
      const ents = await ctx.db.select({ f: s.clientEntities.familyName }).from(s.clientEntities).where(and(eq(s.clientEntities.clientId, job.clientId), ne(s.clientEntities.status, "merged")));
      const fams = [...new Set(ents.map((e) => e.f))].sort();
      return selectedOr(job, fams);
    }
    const vid = String(job.params.libraryVersionId);
    const fams = await ctx.db.select().from(s.entityFamilies).where(eq(s.entityFamilies.libraryVersionId, vid)).orderBy(asc(s.entityFamilies.sort));
    let ids = fams.map((f) => f.id);
    if (job.mode === "missing_only") {
      const used = new Set((await ctx.db.select({ f: s.entities.familyId }).from(s.entities).where(eq(s.entities.libraryVersionId, vid))).map((x) => x.f));
      ids = ids.filter((id) => !used.has(id));
    }
    return selectedOr(job, ids);
  },
  async buildInput(ctx, job, recordIds) {
    if (job.clientId) {
      const client = await loadClient(ctx, job.clientId);
      const profile = await approvedProfile(ctx, job.clientId);
      if (!profile) throw badRequest("Approve the Business Context Profile before generating client-specific entity additions.");
      const ents = await ctx.db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, client.id));
      return {
        sections: [
          ["business_context_profile", profile.data],
          ["families_to_extend", recordIds],
          ["existing_entities", ents.map((e) => `${e.name} (${e.familyName}, ${e.status})`)],
          ["content_restrictions", client.contentRestrictions],
        ],
        extra: "Propose ONLY entities missing from existing_entities that matter for this client's customers. Return every genuinely missing one (no fixed number), and nothing that is filler or a reworded existing entity.",
        maxOutputTokens: 12000,
      };
    }
    const lv = await loadLibraryVersion(ctx, String(job.params.libraryVersionId));
    const ind = (await ctx.db.select().from(s.industries).where(eq(s.industries.id, lv.library.industryId)))[0];
    const fams = await ctx.db.select().from(s.entityFamilies).where(inArray(s.entityFamilies.id, recordIds));
    const existing = await ctx.db.select({ name: s.entities.name }).from(s.entities).where(eq(s.entities.libraryVersionId, lv.version.id));
    return {
      sections: [
        ["industry", { name: ind?.name, description: ind?.description, restrictions: ind?.restrictions }],
        // the library description says which market / country this is for, so the concepts match it
        ["library", { name: lv.library.name, description: lv.library.description }],
        ["families", fams.map((f) => ({ name: f.name, description: f.description }))],
        ["existing_entities", existing.map((e) => e.name)],
      ],
      maxOutputTokens: 12000,
    };
  },
  async apply(ctx, job, output, recordIds, meta) {
    const v = validate(ops.entityLibraryOut, output);
    if (job.clientId) {
      let ok = 0;
      for (const e of v.entities) {
        const id = await upsertCandidate(ctx, job.clientId, job.projectId, {
          name: e.name,
          definition: e.definition,
          familyName: e.family,
          attributes: e.attributes,
          reasonDistinct: "Proposed as a client-specific addition to the base library.",
          source: "ai_suggestion",
        });
        if (id) ok++;
      }
      return { ok, failed: 0, messages: [] };
    }
    const vid = String(job.params.libraryVersionId);
    const fams = await ctx.db.select().from(s.entityFamilies).where(inArray(s.entityFamilies.id, recordIds));
    const famNames = new Set(fams.map((f) => normalizeName(f.name)));
    const res = await addMasterEntities(
      ctx,
      vid,
      v.entities.map((e) => ({
        name: e.name,
        family: famNames.has(normalizeName(e.family)) ? fams.find((f) => normalizeName(f.name) === normalizeName(e.family))!.name : fams[0]?.name ?? e.family,
        definition: e.definition,
        attributes: e.attributes,
        aliases: e.aliases,
        level: e.level,
        applicability: e.applicability_type,
        isAudienceConcept: e.is_audience_concept,
        parent: e.parent,
        source: meta.source,
      })),
    );
    return { ok: res.created, failed: 0, messages: res.duplicates.length ? [`${res.duplicates.length} generated names duplicate existing entities (flagged).`] : [] };
  },
};

/**
 * Where the client sells: the project the user is in (when started from a project page) or all of the
 * client's projects. Entities and decision factors depend on the market (country, legal system), so the
 * prompt follows whichever business and project the user is working on.
 */
async function clientMarket(ctx: Ctx, clientId: string, projectId: string | null) {
  const rows = projectId
    ? await ctx.db.select().from(s.projects).where(and(eq(s.projects.id, projectId), eq(s.projects.clientId, clientId)))
    : await ctx.db.select().from(s.projects).where(eq(s.projects.clientId, clientId));
  return rows.map((p) => ({
    project: p.name,
    type: p.projectType,
    country: p.country,
    state: p.state,
    city: p.city,
    locality: p.locality,
    product_category: p.productCategory,
    service_category: p.serviceCategory,
    audience: p.audienceType,
    use_case: p.useCase,
    description: p.description,
  }));
}

/**
 * Areas of any customer journey. Entity generation runs one area per AI call: each call stays small
 * (fits free-tier limits) and the model gives each area full attention instead of skimming a huge list.
 */
export const ENTITY_AREAS: Record<string, string> = {
  offering: "The product or service itself: its types, variants, features, specifications and components.",
  cost: "Prices, costs, fees, taxes, payment plans, financing, loans and value for money.",
  legal: "Laws, rules, approvals, documents, certificates and contracts the customer deals with, signs or should check before buying (not the business's own back-office compliance).",
  location: "Location, access, connectivity, surroundings, infrastructure and amenities (only if location matters for this business).",
  process: "The steps of researching, choosing, buying, booking, onboarding or delivery, and who is involved in them.",
  trust: "Provider choice: reputation, credentials, quality standards, reviews, guarantees, warranties and support.",
  ownership: "After the purchase: usage, maintenance, ownership duties, resale, returns, renewals and long-term value.",
  risk: "Risks, problems, red flags, common mistakes, disputes and alternatives customers compare against.",
  people: "Customer types and conditions that change which option is right (personas only where they genuinely change what matters; not general wishes like low budget or convenience).",
};

/** Builds the client's whole entity list from the business details; new entities wait for review. */
const clientEntitiesGen: Handler = {
  scope: "client",
  async listRecords(_ctx, job) {
    return selectedOr(job, Object.keys(ENTITY_AREAS));
  },
  async buildInput(ctx, job, recordIds) {
    const client = await loadClient(ctx, job.clientId!);
    const profile = await approvedProfile(ctx, client.id);
    if (!profile) throw badRequest("Approve the business profile first - the entity list is built from it.");
    const ind = client.industryId ? (await ctx.db.select().from(s.industries).where(eq(s.industries.id, client.industryId)))[0] : null;
    const ents = await ctx.db.select({ name: s.clientEntities.name, family: s.clientEntities.familyName, status: s.clientEntities.status }).from(s.clientEntities).where(eq(s.clientEntities.clientId, client.id));
    return {
      sections: [
        ["business", { name: client.name, industry: ind?.name ?? client.industryLabel, website: client.websiteUrl, primary_offerings: client.primaryOfferings, excluded_offerings: client.excludedOfferings, content_restrictions: client.contentRestrictions }],
        ["business_context_profile", profile.data],
        ["market_projects", await clientMarket(ctx, client.id, job.projectId)],
        ["area", recordIds.map((k) => ENTITY_AREAS[k] ?? k).join(" ")],
        ["existing_entities", ents.filter((e) => e.status !== "merged").map((e) => `${e.name} (${e.family})`)],
        ["user_notes", String(job.params.notes ?? "")],
      ],
      maxOutputTokens: 8000,
    };
  },
  async apply(ctx, job, output, _r, meta) {
    const v = validate(ops.entityLibraryOut, output);
    // anything already there - including entities the user excluded or rejected - is never re-added
    const have = new Set((await ctx.db.select({ name: s.clientEntities.name }).from(s.clientEntities).where(eq(s.clientEntities.clientId, job.clientId!))).map((e) => normalizeName(e.name)));
    let ok = 0;
    let skipped = 0;
    for (const e of v.entities) {
      const nn = normalizeName(e.name);
      if (!nn || have.has(nn)) {
        skipped++;
        continue;
      }
      have.add(nn);
      await addClientEntity(ctx, job.clientId!, {
        name: e.name,
        familyName: e.family,
        definition: e.definition,
        attributes: e.attributes,
        aliases: e.aliases,
        level: e.level,
        isAudienceConcept: e.is_audience_concept,
        source: meta.source,
      });
      ok++;
    }
    return { ok, failed: 0, messages: skipped ? [`${skipped} already in the list - skipped.`] : [] };
  },
};

const attributeGeneration: Handler = {
  scope: "client",
  async listRecords(ctx, job) {
    const ents = await ctx.db
      .select()
      .from(s.clientEntities)
      .where(and(eq(s.clientEntities.clientId, job.clientId!), inArray(s.clientEntities.status, ["approved", "pending"])))
      .orderBy(s.clientEntities.code);
    let ids = ents.map((e) => e.id);
    if (job.mode === "missing_only") {
      const withAttrs = new Set(
        (await ctx.db.select({ c: s.entityAttributes.clientEntityId }).from(s.entityAttributes).where(inArray(s.entityAttributes.clientEntityId, ids.length ? ids : ["-"]))).map((x) => x.c),
      );
      ids = ids.filter((id) => !withAttrs.has(id));
    }
    return selectedOr(job, ids);
  },
  async buildInput(ctx, job, recordIds) {
    const ents = await ctx.db.select().from(s.clientEntities).where(inArray(s.clientEntities.id, recordIds));
    const attrs = await ctx.db.select().from(s.entityAttributes).where(inArray(s.entityAttributes.clientEntityId, recordIds));
    return {
      sections: [
        ["entities", ents.map((e) => ({ id: e.code, name: e.name, family: e.familyName, definition: e.definition, existing_attributes: attrs.filter((a) => a.clientEntityId === e.id).map((a) => a.name) }))],
      ],
    };
  },
  async apply(ctx, job, output, recordIds, meta) {
    const v = validate(ops.attributeGenOut, output);
    const ents = await ctx.db.select().from(s.clientEntities).where(inArray(s.clientEntities.id, recordIds));
    const byCode = new Map(ents.map((e) => [e.code.toUpperCase(), e]));
    let ok = 0,
      failed = 0;
    const messages: string[] = [];
    for (const r of v.results) {
      const e = byCode.get(r.entity_id.toUpperCase());
      if (!e) {
        failed++;
        messages.push(`Unknown entity ID ${r.entity_id}`);
        continue;
      }
      const existing = new Set((await ctx.db.select().from(s.entityAttributes).where(eq(s.entityAttributes.clientEntityId, e.id))).map((a) => normalizeName(a.name)));
      for (const a of r.attributes) {
        if (existing.has(normalizeName(a.name))) continue;
        existing.add(normalizeName(a.name));
        await ctx.db.insert(s.entityAttributes).values({ clientEntityId: e.id, name: a.name, description: a.description, source: meta.source, status: "pending" });
      }
      ok++;
    }
    return { ok, failed, messages };
  },
};

/**
 * Duplicates are checked across the WHOLE entity list in one go: splitting by family hid duplicates
 * that sit in different families (e.g. "Title Deed" in Legal vs "Property Title" in Documentation).
 * The list is compact (ID, name, family, short definition), so even a few hundred entities fit.
 */
const DEDUP_ALL = "all_entities";
const entityDedup: Handler = {
  scope: "client",
  async listRecords(ctx, job) {
    const [row] = await ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.clientEntities)
      .where(and(eq(s.clientEntities.clientId, job.clientId!), inArray(s.clientEntities.status, ["approved", "pending"])));
    return (row?.n ?? 0) >= 2 ? [DEDUP_ALL] : [];
  },
  async buildInput(ctx, job) {
    const ents = await ctx.db
      .select()
      .from(s.clientEntities)
      .where(and(eq(s.clientEntities.clientId, job.clientId!), inArray(s.clientEntities.status, ["approved", "pending"])))
      .orderBy(s.clientEntities.code);
    return { sections: [["entities", ents.map((e) => ({ id: e.code, name: e.name, family: e.familyName, definition: e.definition.slice(0, 200), status: e.status }))]] };
  },
  async apply(ctx, job, output, _r, meta) {
    const v = validate(ops.dedupOut, output);
    const cmap = await entityCodeMap(ctx.db, job.clientId!);
    let ok = 0,
      failed = 0;
    const messages: string[] = [];
    for (const sg of v.suggestions) {
      const ids = sg.entity_ids.map((c) => cmap.resolve(c)?.id).filter(Boolean) as string[];
      if (ids.length !== sg.entity_ids.length) {
        failed++;
        messages.push(`Suggestion references unknown IDs: ${sg.entity_ids.join(", ")}`);
        continue;
      }
      await ctx.db.insert(s.entitySuggestions).values({
        clientId: job.clientId!,
        kind: sg.kind,
        affectedEntityIds: ids,
        proposed: { name: sg.proposed_name, definition: sg.proposed_definition, codes: sg.entity_ids },
        reasoning: sg.reasoning,
        source: meta.source,
      });
      ok++;
    }
    return { ok, failed, messages };
  },
};

const decisionVariables: Handler = {
  scope: "client",
  async listRecords(_c, job) {
    return [job.clientId!];
  },
  async buildInput(ctx, job) {
    const client = await loadClient(ctx, job.clientId!);
    const profile = await approvedProfile(ctx, client.id);
    if (!profile) throw badRequest("Approve the Business Context Profile before generating a decision framework.");
    const ind = client.industryId ? (await ctx.db.select().from(s.industries).where(eq(s.industries.id, client.industryId)))[0] : null;
    return {
      sections: [
        ["industry", ind?.name ?? client.industryLabel],
        ["business_context_profile", profile.data],
        ["market_projects", await clientMarket(ctx, client.id, job.projectId)],
        ["user_notes", String(job.params.notes ?? "")],
      ],
    };
  },
  async apply(ctx, job, output, _r, meta) {
    const v = validate(ops.decisionVariablesOut, output);
    const vars = v.variables.map((x, i) => ({
      code: x.code || `V${i + 1}`,
      name: x.name,
      weight: x.weight,
      definition: x.definition,
      inclusionCriteria: x.inclusion_criteria,
      exclusionCriteria: x.exclusion_criteria,
      examples: x.examples,
      weightReason: x.weight_reason,
      sort: i,
    }));
    const codes = new Set<string>();
    vars.forEach((x, i) => {
      if (codes.has(x.code)) x.code = `V${i + 1}`;
      codes.add(x.code);
    });
    await createDraftVersion(ctx, job.clientId!, { variables: vars, source: meta.source, notes: `AI-proposed. Overlap check: ${v.overlap_check}` });
    return { ok: vars.length, failed: 0, messages: [] };
  },
};

const variableMapping: Handler = {
  scope: "client",
  async listRecords(ctx, job) {
    const fw = await currentFramework(ctx.db, job.clientId!);
    if (!fw.approved) throw badRequest("Approve a decision framework (weights totalling 100%) first.");
    job.params.frameworkVersionId = fw.approved.id;
    const ents = await approvedEntities(ctx.db, job.clientId!);
    let ids = ents.map((e) => e.id);
    if (job.mode === "missing_only") {
      const res = await ctx.db.select().from(s.entityWeightResults).where(eq(s.entityWeightResults.frameworkVersionId, fw.approved.id));
      const complete = new Set(res.filter((r) => r.isComplete).map((r) => r.clientEntityId));
      ids = ids.filter((id) => !complete.has(id));
    }
    return selectedOr(job, ids);
  },
  async buildInput(ctx, job, recordIds) {
    const vid = String(job.params.frameworkVersionId);
    const vars = await variablesFor(ctx.db, vid);
    const cat = await entityCatalog(ctx.db, job.clientId!, { onlyIds: recordIds });
    return {
      sections: [
        ["decision_variables", vars.map((v) => ({ id: v.code, name: v.name, definition: v.definition, inclusion: v.inclusionCriteria, exclusion: v.exclusionCriteria, examples: v.examples }))],
        ["entities", cat.map(({ _id, ...e }) => e)],
      ],
    };
  },
  async apply(ctx, job, output, recordIds, meta) {
    const v = validate(ops.variableMappingOut, output);
    const vid = String(job.params.frameworkVersionId);
    const fw = await currentFramework(ctx.db, job.clientId!);
    if (fw.approved?.id !== vid) throw badRequest("The approved framework version changed while the job was running; results were not applied.");
    const vars = await variablesFor(ctx.db, vid);
    const varByCode = new Map(vars.map((x) => [x.code.toUpperCase(), x]));
    const ents = await ctx.db.select().from(s.clientEntities).where(inArray(s.clientEntities.id, recordIds));
    const entByCode = new Map(ents.map((e) => [e.code.toUpperCase(), e]));
    let ok = 0,
      failed = 0;
    const messages: string[] = [];
    const seen = new Set<string>();
    for (const r of v.results) {
      const e = entByCode.get(r.entity_id.toUpperCase());
      if (!e) {
        failed++;
        messages.push(`Unknown or out-of-batch entity ID ${r.entity_id}`);
        continue;
      }
      seen.add(e.id);
      const existing = await ctx.db
        .select()
        .from(s.entityVariableMappings)
        .where(and(eq(s.entityVariableMappings.frameworkVersionId, vid), eq(s.entityVariableMappings.clientEntityId, e.id)));
      let unknownVar = 0;
      for (const m of r.mappings) {
        const variable = varByCode.get(m.variable_id.toUpperCase());
        if (!variable) {
          unknownVar++;
          continue;
        }
        const cur = existing.find((x) => x.variableId === variable.id);
        if (cur?.userReviewed) continue; // never overwrite user decisions
        const set = { value: m.applicable ? "yes" : "no", reason: m.reason, source: meta.source, userReviewed: false, updatedAt: new Date() };
        await ctx.db
          .insert(s.entityVariableMappings)
          .values({ frameworkVersionId: vid, clientEntityId: e.id, variableId: variable.id, ...set })
          .onConflictDoUpdate({ target: [s.entityVariableMappings.frameworkVersionId, s.entityVariableMappings.clientEntityId, s.entityVariableMappings.variableId], set });
      }
      if (unknownVar) messages.push(`${e.code}: ${unknownVar} unknown variable IDs ignored`);
      await recalcEntity(ctx.db, vid, e.id);
      ok++;
    }
    const missing = recordIds.filter((id) => !seen.has(id));
    if (missing.length) {
      failed += missing.length;
      messages.push(`${missing.length} entities missing from AI output (left unreviewed).`);
    }
    return { ok, failed, messages };
  },
};

const promptMapping: Handler = {
  scope: "project",
  async listRecords(ctx, job) {
    const ps = await ctx.db
      .select({ id: s.prompts.id, st: s.prompts.mappingStatus, rv: s.prompts.reviewStatus })
      .from(s.prompts)
      .where(and(eq(s.prompts.projectId, job.projectId!), ne(s.prompts.duplicateStatus, "excluded")))
      .orderBy(s.prompts.code);
    let ids = ps.map((p) => p.id);
    if (job.mode === "missing_only") ids = ps.filter((p) => p.st === "unmapped" || p.st === "failed").map((p) => p.id);
    return selectedOr(job, ids);
  },
  async buildInput(ctx, job, recordIds) {
    const { client, summary } = await projectContextSummary(ctx, job.projectId!);
    const cat = await entityCatalog(ctx.db, client.id);
    if (!cat.length) throw badRequest("There are no approved entities to map prompts against.");
    const dict = await ctx.db.select().from(s.disambiguationTerms).where(eq(s.disambiguationTerms.clientId, client.id));
    const ents = await ctx.db.select().from(s.clientEntities).where(eq(s.clientEntities.clientId, client.id));
    const excluded = ents.filter((e) => e.status === "excluded").map((e) => e.name);
    const ps = await ctx.db.select().from(s.prompts).where(inArray(s.prompts.id, recordIds)).orderBy(s.prompts.code);
    return {
      sections: [
        ["project_context", summary],
        ["approved_entity_catalog", cat.map(({ _id, definition, ...e }) => ({ ...e, definition: definition.slice(0, 140) }))],
        ["excluded_concepts", excluded],
        [
          "disambiguation_dictionary",
          dict.map((d) => ({ term: d.term, treatment: d.treatment, maps_to: d.mappedClientEntityId ? ents.find((e) => e.id === d.mappedClientEntityId)?.code ?? "" : "", note: d.note })),
        ],
        ["prompts", ps.map((p) => ({ id: p.code, prompt: p.promptText, keyword: p.keyword, location: p.location }))],
      ],
      maxOutputTokens: 12000,
    };
  },
  async apply(ctx, job, output, recordIds, meta) {
    const v = validate(ops.promptMappingOut, output);
    const { client } = await loadProject(ctx, job.projectId!);
    const ps = await ctx.db.select().from(s.prompts).where(inArray(s.prompts.id, recordIds));
    const pByCode = new Map(ps.map((p) => [p.code.toUpperCase(), p]));
    const cmap = await entityCodeMap(ctx.db, client.id);
    const dict = await ctx.db.select().from(s.disambiguationTerms).where(eq(s.disambiguationTerms.clientId, client.id));
    const dictNames = new Map(dict.map((d) => [normalizeName(d.term), d]));
    let ok = 0,
      failed = 0;
    const messages: string[] = [];
    const seen = new Set<string>();
    for (const r of v.results) {
      const p = pByCode.get(r.prompt_id.toUpperCase());
      if (!p) {
        failed++;
        messages.push(`Unknown prompt ID ${r.prompt_id}`);
        continue;
      }
      seen.add(p.id);
      if (p.reviewStatus === "reviewed" && job.mode !== "regenerate_selected") continue; // user-reviewed mappings are preserved
      // replace previous AI output for this prompt (manual/review mappings kept)
      await ctx.db.delete(s.promptEntityMappings).where(and(eq(s.promptEntityMappings.promptId, p.id), inArray(s.promptEntityMappings.source, ["ai", "manual_ai_import"])));
      await ctx.db.delete(s.promptAttributeMappings).where(and(eq(s.promptAttributeMappings.promptId, p.id), inArray(s.promptAttributeMappings.source, ["ai", "manual_ai_import"])));
      await ctx.db.delete(s.promptContextTerms).where(eq(s.promptContextTerms.promptId, p.id));
      if (r.status === "requires_previous_context" || r.status === "ambiguous") {
        await ctx.db.update(s.prompts).set({ mappingStatus: r.status, mappingReasoning: r.reasoning, mappingSource: meta.source }).where(eq(s.prompts.id, p.id));
        ok++;
        continue;
      }
      const bad: string[] = [];
      for (const e of r.existing_entities) {
        const ent = cmap.resolve(e.entity_id);
        if (!ent || ent.status !== "approved") {
          bad.push(e.entity_id);
          continue;
        }
        await ctx.db.insert(s.promptEntityMappings).values({ promptId: p.id, clientEntityId: ent.id, reasoning: e.reason, source: meta.source }).onConflictDoNothing();
      }
      for (const a of r.attributes) {
        const ent = a.entity_id ? cmap.resolve(a.entity_id) : null;
        await ctx.db.insert(s.promptAttributeMappings).values({ promptId: p.id, clientEntityId: ent?.id ?? null, attributeName: a.name, isNew: a.is_new, source: meta.source });
        if (a.is_new && ent) {
          const nn = normalizeName(a.name);
          const [existing] = await ctx.db
            .select()
            .from(s.newAttributeCandidates)
            .where(and(eq(s.newAttributeCandidates.clientId, client.id), eq(s.newAttributeCandidates.clientEntityId, ent.id), eq(s.newAttributeCandidates.normalizedName, nn)))
            .limit(1);
          if (existing) {
            if (!existing.sourcePromptIds.includes(p.id))
              await ctx.db.update(s.newAttributeCandidates).set({ sourcePromptIds: [...existing.sourcePromptIds, p.id] }).where(eq(s.newAttributeCandidates.id, existing.id));
          } else
            await ctx.db.insert(s.newAttributeCandidates).values({ clientId: client.id, projectId: job.projectId, clientEntityId: ent.id, name: a.name, normalizedName: nn, sourcePromptIds: [p.id] });
        }
      }
      for (const loc of r.locations) await ctx.db.insert(s.promptContextTerms).values({ promptId: p.id, term: loc, kind: "location" });
      for (const pn of r.project_names) {
        const npn = normalizeName(pn);
        const d = dictNames.get(npn) ?? [...dictNames.entries()].find(([k]) => k && new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(npn))?.[1];
        await ctx.db.insert(s.promptContextTerms).values({ promptId: p.id, term: pn, kind: "project_name", mappedClientEntityId: d?.mappedClientEntityId ?? null });
        if (d?.mappedClientEntityId)
          await ctx.db.insert(s.promptEntityMappings).values({ promptId: p.id, clientEntityId: d.mappedClientEntityId, reasoning: `Project name "${pn}" mapped via disambiguation dictionary`, source: meta.source }).onConflictDoNothing();
      }
      for (const ne of r.new_entities) {
        const nn = normalizeName(ne.name);
        const d = dictNames.get(nn) ?? [...dictNames.entries()].find(([k]) => k && nn.includes(k))?.[1];
        if (d && (d.treatment === "exclude" || d.treatment === "project_name")) {
          messages.push(`${p.code}: "${ne.name}" ignored (disambiguation dictionary: ${d.treatment}).`);
          continue;
        }
        const exact = cmap.byName.get(ne.name.trim().toLowerCase());
        if (exact && exact.status === "approved") {
          await ctx.db.insert(s.promptEntityMappings).values({ promptId: p.id, clientEntityId: exact.id, reasoning: "Matched existing entity by name", source: meta.source }).onConflictDoNothing();
          continue;
        }
        await upsertCandidate(ctx, client.id, job.projectId, {
          name: ne.name,
          definition: ne.definition,
          familyName: ne.family,
          attributes: ne.attributes,
          relatedEntityIds: ne.related_entity_ids.map((x) => cmap.resolve(x)?.id).filter(Boolean) as string[],
          reasonDistinct: ne.reason_distinct,
          source: "prompt_discovery",
          promptIds: [p.id],
        });
      }
      await ctx.db
        .update(s.prompts)
        .set({ mappingStatus: r.status === "no_relevant_entity" ? "no_relevant_entity" : "mapped", mappingReasoning: [r.reasoning, bad.length ? `Rejected unknown/unapproved IDs: ${bad.join(", ")}` : ""].filter(Boolean).join(" "), mappingSource: meta.source })
        .where(eq(s.prompts.id, p.id));
      await refreshPromptStatus(ctx, p.id);
      if (bad.length) messages.push(`${p.code}: rejected IDs ${bad.join(", ")}`);
      ok++;
    }
    const missing = ps.filter((p) => !seen.has(p.id));
    for (const p of missing) await ctx.db.update(s.prompts).set({ mappingStatus: "failed", mappingReasoning: "Missing from AI output" }).where(eq(s.prompts.id, p.id));
    if (missing.length) {
      failed += missing.length;
      messages.push(`${missing.length} prompts missing from AI output (marked failed, retry them).`);
    }
    return { ok, failed, messages };
  },
};

const newEntityRefine: Handler = {
  scope: "client",
  async listRecords(_c, job) {
    return selectedOr(job, (job.params.recordIds as string[]) ?? []);
  },
  async buildInput(ctx, job, recordIds) {
    const [c] = await ctx.db.select().from(s.newEntityCandidates).where(and(eq(s.newEntityCandidates.id, recordIds[0]), eq(s.newEntityCandidates.clientId, job.clientId!)));
    if (!c) throw badRequest("Candidate not found.");
    const prompts = await ctx.db
      .select({ code: s.prompts.code, text: s.prompts.promptText })
      .from(s.newEntityCandidatePrompts)
      .innerJoin(s.prompts, eq(s.prompts.id, s.newEntityCandidatePrompts.promptId))
      .where(eq(s.newEntityCandidatePrompts.candidateId, c.id));
    const cat = await entityCatalog(ctx.db, job.clientId!, { includeAttributes: false });
    return {
      sections: [
        ["candidate", { name: c.name, definition: c.definition, family: c.familyName, attributes: c.suggestedAttributes }],
        ["source_prompts", prompts],
        ["approved_entity_catalog", cat.map((e) => ({ id: e.id, name: e.name, family: e.family }))],
      ],
    };
  },
  async apply(ctx, job, output, recordIds) {
    const v = validate(ops.newEntityRefineOut, output);
    const cmap = await entityCodeMap(ctx.db, job.clientId!);
    const closest = v.closest_existing_entity_id ? cmap.resolve(v.closest_existing_entity_id) : null;
    await ctx.db
      .update(s.newEntityCandidates)
      .set({
        definition: v.definition,
        familyName: v.family,
        suggestedAttributes: v.attributes,
        reasonDistinct: v.reasoning,
        duplicateWarning: v.is_distinct ? "" : `AI suggests this may duplicate ${closest ? `${closest.code} ${closest.name}` : "an existing entity"}.`,
        relatedEntityIds: closest ? [closest.id] : [],
        status: "pending",
      })
      .where(and(eq(s.newEntityCandidates.id, recordIds[0]), eq(s.newEntityCandidates.clientId, job.clientId!)));
    return { ok: 1, failed: 0, messages: [] };
  },
};

const contextCandidates: Handler = {
  scope: "project",
  async listRecords(ctx, job) {
    const { client } = await loadProject(ctx, job.projectId!);
    const ents = await approvedEntities(ctx.db, client.id);
    const na = new Set(
      (await ctx.db.select().from(s.entityContextApplicability).where(and(eq(s.entityContextApplicability.projectId, job.projectId!), eq(s.entityContextApplicability.applicability, "not_applicable")))).map(
        (x) => x.clientEntityId,
      ),
    );
    return selectedOr(job, [...new Set(ents.filter((e) => !na.has(e.id)).map((e) => e.familyName))].sort());
  },
  async buildInput(ctx, job, recordIds) {
    const { client, summary, project } = await projectContextSummary(ctx, job.projectId!);
    const ents = (await approvedEntities(ctx.db, client.id)).filter((e) => recordIds.includes(e.familyName));
    const insts = await ctx.db.select().from(s.contextInstances).where(eq(s.contextInstances.projectId, project.id));
    const sources = await ctx.db.select().from(s.contextSources).where(eq(s.contextSources.projectId, project.id));
    let budget = 30000;
    const srcData = sources.map((x) => {
      const take = Math.max(0, Math.min(budget, 8000, x.extractedText.length));
      budget -= take;
      return { url: x.url, title: x.title, verification: x.verificationStatus, text: x.extractedText.slice(0, take) };
    });
    return {
      sections: [
        ["project_context", { ...summary, existing_research: project.existingResearch.slice(0, 8000) }],
        ["entities", ents.map((e) => ({ id: e.code, name: e.name, family: e.familyName, definition: e.definition.slice(0, 160) }))],
        ["existing_instances", insts.map((i) => i.name)],
        ["source_material", srcData],
      ],
      grounding: !!job.params.grounding,
    };
  },
  async apply(ctx, job, output, _r, meta) {
    const v = validate(ops.contextCandidatesOut, output);
    const { client } = await loadProject(ctx, job.projectId!);
    const cmap = await entityCodeMap(ctx.db, client.id);
    const sources = await ctx.db.select().from(s.contextSources).where(eq(s.contextSources.projectId, job.projectId!));
    const knownUrls = new Map(sources.filter((x) => x.url).map((x) => [x.url, x]));
    const grounded = new Map((meta.groundingSources ?? []).map((g) => [g.url, g]));
    const existing = await ctx.db.select().from(s.contextInstances).where(eq(s.contextInstances.projectId, job.projectId!));
    let ok = 0,
      failed = 0;
    const messages: string[] = [];
    for (const i of v.instances) {
      const ent = cmap.resolve(i.entity_id);
      if (!ent || ent.status !== "approved") {
        failed++;
        messages.push(`"${i.name}": unknown/unapproved entity ${i.entity_id}`);
        continue;
      }
      if (existing.some((x) => normalizeName(x.name) === normalizeName(i.name) && x.clientEntityId === ent.id)) continue;
      const id = await upsertInstance(ctx, job.projectId!, {
        clientEntityId: ent.id,
        contextType: i.context_type,
        name: i.name,
        attributes: i.attributes,
        relationship: i.relationship,
        applicability: i.applicability,
        notes: i.claim ? `AI claim (unverified): ${i.claim}` : "",
        source: meta.source === "ai" ? "ai_proposed" : "manual_ai_import",
        verificationStatus: "requires_verification",
      });
      // Only accept URLs present in supplied sources or returned by the provider's search grounding.
      if (i.source_url) {
        const known = knownUrls.get(i.source_url);
        if (known) await linkSource(ctx, job.projectId!, id, known.id, i.claim);
        else if (grounded.has(i.source_url)) {
          const sid = await addSource(ctx, job.projectId!, { url: i.source_url, title: grounded.get(i.source_url)!.title || i.source_title, text: i.claim });
          await ctx.db.update(s.contextSources).set({ sourceKind: "search_grounding" }).where(eq(s.contextSources.id, sid));
          await linkSource(ctx, job.projectId!, id, sid, i.claim);
        } else messages.push(`"${i.name}": discarded unsupported source URL (not in supplied sources or search results).`);
      }
      ok++;
    }
    return { ok, failed, messages };
  },
};

const contextApplicability: Handler = {
  scope: "project",
  async listRecords(ctx, job) {
    const { client } = await loadProject(ctx, job.projectId!);
    const ents = await approvedEntities(ctx.db, client.id);
    let ids = ents.map((e) => e.id);
    if (job.mode === "missing_only") {
      const rows = await ctx.db.select().from(s.entityContextApplicability).where(eq(s.entityContextApplicability.projectId, job.projectId!));
      const done = new Set(rows.filter((r) => r.applicability !== "requires_review" || r.userReviewed).map((r) => r.clientEntityId));
      ids = ids.filter((id) => !done.has(id));
    }
    return selectedOr(job, ids);
  },
  async buildInput(ctx, job, recordIds) {
    const { client, summary, project } = await projectContextSummary(ctx, job.projectId!);
    const cat = await entityCatalog(ctx.db, client.id, { onlyIds: recordIds, includeAttributes: false });
    const insts = await ctx.db.select().from(s.contextInstances).where(and(eq(s.contextInstances.projectId, project.id), ne(s.contextInstances.reviewStatus, "rejected")));
    return {
      sections: [
        ["project_context", summary],
        ["context_instances", insts.map((i) => ({ name: i.name, type: i.contextType, verification: i.verificationStatus }))],
        ["entities", cat.map((e) => ({ id: e.id, name: e.name, family: e.family, definition: e.definition.slice(0, 160) }))],
      ],
    };
  },
  async apply(ctx, job, output, recordIds, meta) {
    const v = validate(ops.contextApplicabilityOut, output);
    const ents = await ctx.db.select().from(s.clientEntities).where(inArray(s.clientEntities.id, recordIds));
    const byCode = new Map(ents.map((e) => [e.code.toUpperCase(), e]));
    const reviewed = new Set(
      (await ctx.db.select().from(s.entityContextApplicability).where(and(eq(s.entityContextApplicability.projectId, job.projectId!), eq(s.entityContextApplicability.userReviewed, true)))).map(
        (r) => r.clientEntityId,
      ),
    );
    const entries: Array<{ entityId: string; applicability: string; reason: string }> = [];
    const messages: string[] = [];
    let failed = 0;
    for (const r of v.results) {
      const e = byCode.get(r.entity_id.toUpperCase());
      if (!e) {
        failed++;
        messages.push(`Unknown entity ID ${r.entity_id}`);
        continue;
      }
      if (reviewed.has(e.id)) continue;
      entries.push({ entityId: e.id, applicability: r.applicability, reason: r.reason });
    }
    if (entries.length) await setApplicability(ctx, job.projectId!, entries, meta.source);
    return { ok: entries.length, failed, messages };
  },
};

/**
 * Company + buyer context for topic generation: the approved business profile (who the customers
 * are and what they struggle with), the decision factors and which ones each entity answers "Yes"
 * to, the words people use for each entity, and the topics that already exist.
 */
async function topicCompanyContext(ctx: Ctx, clientId: string, projectId: string, entityIds: string[]) {
  const prof = await approvedProfile(ctx, clientId);
  const d = (prof?.data ?? {}) as Record<string, unknown>;
  const pick = (k: string) => d[k] ?? (Array.isArray(d[k]) ? [] : "");
  const profile = prof
    ? {
        business_model: pick("business_model"),
        primary_offerings: pick("primary_offerings"),
        customer_types: pick("customer_types"),
        customer_problems: pick("customer_problems"),
        purchase_journey: pick("purchase_journey"),
        business_goals: pick("business_goals"),
        content_opportunities: pick("content_opportunities"),
        target_page_types: pick("target_page_types"),
        excluded_subject_areas: pick("excluded_subject_areas"),
      }
    : { note: "No approved business profile yet - infer customers only from project_context." };

  const fw = await currentFramework(ctx.db, clientId);
  const vars = fw.approved ? await variablesFor(ctx.db, fw.approved.id) : [];
  const factors = vars.map((v) => ({ name: v.name, weight_pct: Number(v.weight), meaning: v.definition.slice(0, 160) }));
  const yesFactors = new Map<string, string[]>();
  if (fw.approved && entityIds.length) {
    const maps = await ctx.db
      .select()
      .from(s.entityVariableMappings)
      .where(and(eq(s.entityVariableMappings.frameworkVersionId, fw.approved.id), inArray(s.entityVariableMappings.clientEntityId, entityIds), eq(s.entityVariableMappings.value, "yes")));
    const vById = new Map(vars.map((v) => [v.id, v]));
    for (const m of maps) {
      const v = vById.get(m.variableId);
      if (v) yesFactors.set(m.clientEntityId, [...(yesFactors.get(m.clientEntityId) ?? []), `${v.name} (${Number(v.weight)}%)`]);
    }
    for (const [k, list] of yesFactors) yesFactors.set(k, list.sort((a, b) => Number(b.match(/\(([\d.]+)%\)$/)?.[1] ?? 0) - Number(a.match(/\(([\d.]+)%\)$/)?.[1] ?? 0)));
  }

  const aliases = new Map<string, string[]>();
  const attributes = new Map<string, string[]>();
  if (entityIds.length) {
    for (const a of await ctx.db.select().from(s.entityAliases).where(inArray(s.entityAliases.clientEntityId, entityIds)))
      if (a.clientEntityId) aliases.set(a.clientEntityId, [...(aliases.get(a.clientEntityId) ?? []), a.alias].slice(0, 6));
    for (const a of await ctx.db.select().from(s.entityAttributes).where(and(inArray(s.entityAttributes.clientEntityId, entityIds), eq(s.entityAttributes.status, "approved"))))
      if (a.clientEntityId) attributes.set(a.clientEntityId, [...(attributes.get(a.clientEntityId) ?? []), a.name].slice(0, 8));
  }

  const existing = await ctx.db
    .select({ code: s.topics.code, narrow: s.topics.narrowTopic })
    .from(s.topics)
    .where(and(eq(s.topics.projectId, projectId), notInArray(s.topics.reviewStatus, ACTIVE_EXCLUDED), isNull(s.topics.mergedIntoId)))
    .orderBy(desc(s.topics.createdAt))
    .limit(150);

  return { profile, factors, yesFactors, aliases, attributes, existingTopics: existing.map((t) => ({ id: t.code, narrow_topic: t.narrow })) };
}

async function weightMap(ctx: Ctx, clientId: string) {
  const fw = await currentFramework(ctx.db, clientId);
  const rows = fw.approved ? await ctx.db.select().from(s.entityWeightResults).where(eq(s.entityWeightResults.frameworkVersionId, fw.approved.id)) : [];
  return new Map(rows.map((r) => [r.clientEntityId, Number(r.weightedCoverage)]));
}

const relationshipGeneration: Handler = {
  scope: "project",
  async listRecords(ctx, job) {
    const { client } = await loadProject(ctx, job.projectId!);
    const ents = await approvedEntities(ctx.db, client.id);
    const na = new Set(
      (await ctx.db.select().from(s.entityContextApplicability).where(and(eq(s.entityContextApplicability.projectId, job.projectId!), eq(s.entityContextApplicability.applicability, "not_applicable")))).map(
        (x) => x.clientEntityId,
      ),
    );
    const w = await weightMap(ctx, client.id);
    let list = ents.filter((e) => !na.has(e.id) && !e.isAudienceConcept);
    if (job.params.familyName) list = list.filter((e) => e.familyName === job.params.familyName);
    // weighted coverage guides ordering (higher weight explored first); it never sets a quota
    list.sort((a, b) => (w.get(b.id) ?? -1) - (w.get(a.id) ?? -1));
    let ids = list.map((e) => e.id);
    if (job.mode === "missing_only") {
      const has = new Set((await ctx.db.select({ p: s.entityRelationships.primaryEntityId }).from(s.entityRelationships).where(eq(s.entityRelationships.projectId, job.projectId!))).map((r) => r.p));
      ids = ids.filter((id) => !has.has(id));
    }
    return selectedOr(job, ids);
  },
  async buildInput(ctx, job, recordIds) {
    const { client, summary, project } = await projectContextSummary(ctx, job.projectId!);
    const w = await weightMap(ctx, client.id);
    const cat = await entityCatalog(ctx.db, client.id);
    const na = new Set(
      (await ctx.db.select().from(s.entityContextApplicability).where(and(eq(s.entityContextApplicability.projectId, project.id), eq(s.entityContextApplicability.applicability, "not_applicable")))).map(
        (x) => x.clientEntityId,
      ),
    );
    const primaries = cat.filter((e) => recordIds.includes(e._id));
    const insts = await ctx.db.select().from(s.contextInstances).where(and(eq(s.contextInstances.projectId, project.id), eq(s.contextInstances.reviewStatus, "approved")));
    const pm = await ctx.db
      .select({ code: s.prompts.code, text: s.prompts.promptText, e: s.promptEntityMappings.clientEntityId })
      .from(s.promptEntityMappings)
      .innerJoin(s.prompts, eq(s.prompts.id, s.promptEntityMappings.promptId))
      .where(and(eq(s.prompts.projectId, project.id), inArray(s.promptEntityMappings.clientEntityId, recordIds)))
      .limit(60);
    return {
      sections: [
        ["project_context", summary],
        ["primary_entities", primaries.map(({ _id, ...e }) => ({ ...e, weighted_decision_coverage_pct: w.get(_id) ?? null }))],
        ["supporting_entity_catalog", cat.filter((e) => !na.has(e._id)).map((e) => ({ id: e.id, name: e.name, family: e.family }))],
        ["approved_context_instances", insts.map((i) => ({ id: i.code, name: i.name, type: i.contextType, entity: cat.find((c) => c._id === i.clientEntityId)?.id ?? "" }))],
        ["related_prompts", [...new Map(pm.map((p) => [p.code, { id: p.code, prompt: p.text }])).values()]],
      ],
      extra: "Weighted decision coverage indicates research attention only. Lower-weight entities can lead when they represent a distinct customer question.",
    };
  },
  async apply(ctx, job, output, recordIds, meta) {
    const v = validate(ops.relationshipOut, output);
    const { client } = await loadProject(ctx, job.projectId!);
    const cmap = await entityCodeMap(ctx.db, client.id);
    const insts = await ctx.db.select().from(s.contextInstances).where(eq(s.contextInstances.projectId, job.projectId!));
    const ps = await ctx.db.select({ id: s.prompts.id, code: s.prompts.code }).from(s.prompts).where(eq(s.prompts.projectId, job.projectId!));
    const pByCode = new Map(ps.map((p) => [p.code.toUpperCase(), p.id]));
    let ok = 0,
      failed = 0;
    const messages: string[] = [];
    for (const r of v.relationships) {
      const p = cmap.resolve(r.primary_entity_id);
      if (!p || !recordIds.includes(p.id)) {
        failed++;
        messages.push(`Primary ${r.primary_entity_id} is unknown or not in this batch`);
        continue;
      }
      const sup = r.supporting_entity_ids.map((x) => cmap.resolve(x));
      if (sup.some((x) => !x || x.status !== "approved")) {
        failed++;
        messages.push(`Relationship for ${r.primary_entity_id} references unknown/unapproved supporting IDs`);
        continue;
      }
      try {
        const res = await createRelationship(ctx, job.projectId!, {
          primaryEntityId: p.id,
          supportingEntityIds: sup.map((x) => x!.id),
          attribute: r.attribute,
          relationshipType: r.relationship_type,
          customType: r.custom_type,
          description: r.description,
          contextInstanceIds: r.context_instance_ids.map((c) => insts.find((i) => i.code.toUpperCase() === c.toUpperCase())?.id).filter(Boolean) as string[],
          promptIds: r.prompt_ids.map((c) => pByCode.get(c.toUpperCase())).filter(Boolean) as string[],
          source: meta.source === "ai" ? "ai_suggestion" : "manual_ai_import",
          reviewStatus: "pending",
        });
        if (!res.duplicate) ok++;
      } catch (e) {
        failed++;
        messages.push((e as Error).message);
      }
    }
    return { ok, failed, messages };
  },
};

const topicGeneration: Handler = {
  scope: "project",
  async listRecords(ctx, job) {
    let rels = await ctx.db.select().from(s.entityRelationships).where(and(eq(s.entityRelationships.projectId, job.projectId!), eq(s.entityRelationships.reviewStatus, "approved"))).orderBy(s.entityRelationships.code);
    if (!rels.length) throw badRequest("Approve entity relationships before generating topics.");
    if (job.params.familyName) {
      const { client } = await loadProject(ctx, job.projectId!);
      const fam = new Set((await ctx.db.select().from(s.clientEntities).where(and(eq(s.clientEntities.clientId, client.id), eq(s.clientEntities.familyName, String(job.params.familyName))))).map((e) => e.id));
      rels = rels.filter((r) => fam.has(r.primaryEntityId));
    }
    if (job.params.contextInstanceId) {
      const linked = new Set((await ctx.db.select().from(s.relationshipContexts).where(eq(s.relationshipContexts.contextInstanceId, String(job.params.contextInstanceId)))).map((x) => x.relationshipId));
      rels = rels.filter((r) => linked.has(r.id));
    }
    let ids = rels.map((r) => r.id);
    if (job.mode === "missing_only") {
      const has = new Set(
        (await ctx.db.select({ r: s.topics.relationshipId }).from(s.topics).where(and(eq(s.topics.projectId, job.projectId!), notInArray(s.topics.reviewStatus, ACTIVE_EXCLUDED)))).map((x) => x.r),
      );
      ids = ids.filter((id) => !has.has(id));
    }
    return selectedOr(job, ids);
  },
  async buildInput(ctx, job, recordIds) {
    const { client, summary, project, industry } = await projectContextSummary(ctx, job.projectId!);
    const w = await weightMap(ctx, client.id);
    const rels = await ctx.db.select().from(s.entityRelationships).where(inArray(s.entityRelationships.id, recordIds));
    const re = await ctx.db.select().from(s.relationshipEntities).where(inArray(s.relationshipEntities.relationshipId, recordIds));
    const rc = await ctx.db
      .select({ rid: s.relationshipContexts.relationshipId, code: s.contextInstances.code, name: s.contextInstances.name, rs: s.contextInstances.reviewStatus })
      .from(s.relationshipContexts)
      .innerJoin(s.contextInstances, eq(s.contextInstances.id, s.relationshipContexts.contextInstanceId))
      .where(inArray(s.relationshipContexts.relationshipId, recordIds));
    const rp = await ctx.db
      .select({ rid: s.relationshipPrompts.relationshipId, code: s.prompts.code, text: s.prompts.promptText })
      .from(s.relationshipPrompts)
      .innerJoin(s.prompts, eq(s.prompts.id, s.relationshipPrompts.promptId))
      .where(inArray(s.relationshipPrompts.relationshipId, recordIds));
    const entIds = [...new Set(re.map((x) => x.clientEntityId))];
    const ents = await ctx.db.select().from(s.clientEntities).where(inArray(s.clientEntities.id, entIds));
    const eById = new Map(ents.map((e) => [e.id, e]));
    const other = await ctx.db
      .select({ code: s.prompts.code, text: s.prompts.promptText })
      .from(s.promptEntityMappings)
      .innerJoin(s.prompts, eq(s.prompts.id, s.promptEntityMappings.promptId))
      .where(and(eq(s.prompts.projectId, project.id), inArray(s.promptEntityMappings.clientEntityId, entIds), ne(s.prompts.duplicateStatus, "excluded")))
      .limit(80);
    const insts = await ctx.db.select().from(s.contextInstances).where(and(eq(s.contextInstances.projectId, project.id), eq(s.contextInstances.reviewStatus, "approved")));
    const contextAllowed = !!project.contextApprovedAt;
    const tc = await topicCompanyContext(ctx, client.id, project.id, entIds);
    return {
      sections: [
        ["project_context", summary],
        // who the company serves, their problems and journey - so topics answer real customer needs
        ["business_profile", tc.profile],
        // what makes an entity matter to buyers (weights add up to 100%)
        ["decision_factors", tc.factors],
        ["journey_stages", industry?.journeyStages?.length ? industry.journeyStages : ["Awareness", "Research", "Evaluation", "Due Diligence", "Purchase", "Post-Purchase"]],
        ["content_genres", industry?.contentGenres ?? []],
        ["destination_types", ops.DESTINATIONS],
        ["approved_context_instances", insts.map((i) => ({ id: i.code, name: i.name, type: i.contextType }))],
        [
          "approved_relationships",
          rels.map((r) => {
            const p = eById.get(r.primaryEntityId);
            return {
              id: r.code,
              primary: p
                ? {
                    id: p.code,
                    name: p.name,
                    family: p.familyName,
                    definition: p.definition.slice(0, 200),
                    also_called: tc.aliases.get(p.id) ?? [],
                    attributes: tc.attributes.get(p.id) ?? [],
                    importance_pct: w.get(p.id) ?? null,
                    decision_factors_yes: tc.yesFactors.get(p.id) ?? [],
                  }
                : null,
              supporting: re
                .filter((x) => x.relationshipId === r.id && x.role === "supporting")
                .map((x) => eById.get(x.clientEntityId))
                .map((e) => ({ id: e?.code, name: e?.name, also_called: e ? (tc.aliases.get(e.id) ?? []) : [] })),
              attribute: r.attribute,
              type: r.relationshipType,
              description: r.description,
              contexts: rc.filter((x) => x.rid === r.id && x.rs === "approved").map((x) => ({ id: x.code, name: x.name })),
              prompts: rp.filter((x) => x.rid === r.id).map((x) => ({ id: x.code, prompt: x.text })),
            };
          }),
        ],
        ["other_relevant_prompts", [...new Map(other.map((o) => [o.code, { id: o.code, prompt: o.text }])).values()]],
        // so the AI does not repeat or reword topics that already exist
        ["existing_topics", tc.existingTopics],
      ],
      extra: contextAllowed
        ? ""
        : 'IMPORTANT: The context layer for this project is NOT approved. Generate ONLY topic_type "generic" topics and leave context_instance_ids empty.',
      maxOutputTokens: 12000,
    };
  },
  async apply(ctx, job, output, recordIds, meta) {
    const v = validate(ops.topicGenOut, output);
    const { client, project } = await loadProject(ctx, job.projectId!);
    const cmap = await entityCodeMap(ctx.db, client.id);
    const rels = await ctx.db.select().from(s.entityRelationships).where(inArray(s.entityRelationships.id, recordIds));
    const relByCode = new Map(rels.map((r) => [r.code.toUpperCase(), r]));
    const insts = await ctx.db.select().from(s.contextInstances).where(eq(s.contextInstances.projectId, project.id));
    const ps = await ctx.db.select({ id: s.prompts.id, code: s.prompts.code }).from(s.prompts).where(eq(s.prompts.projectId, project.id));
    const pByCode = new Map(ps.map((p) => [p.code.toUpperCase(), p.id]));
    if (job.mode === "regenerate_selected") await supersedeCandidates(ctx, project.id, { primaryEntityIds: rels.map((r) => r.primaryEntityId) });
    let ok = 0,
      failed = 0;
    const messages: string[] = [];
    // Near-duplicate guard: one article should not be split into "...buying land" and "...buying a plot".
    const seen = (
      await ctx.db
        .select({ code: s.topics.code, narrow: s.topics.narrowTopic, primary: s.topics.primaryEntityId })
        .from(s.topics)
        .where(and(eq(s.topics.projectId, project.id), notInArray(s.topics.reviewStatus, ACTIVE_EXCLUDED), isNull(s.topics.mergedIntoId)))
    ).map((x) => ({ label: x.code, narrow: x.narrow, primary: x.primary as string | null }));
    for (const t of v.topics) {
      const p = cmap.resolve(t.primary_entity_id);
      const rel = t.relationship_id ? relByCode.get(t.relationship_id.toUpperCase()) : undefined;
      const sup = t.supporting_entity_ids.map((x) => cmap.resolve(x));
      if (!p || p.status !== "approved" || sup.some((x) => !x || x.status !== "approved")) {
        failed++;
        messages.push(`"${t.narrow_topic}": references unknown or unapproved entity IDs`);
        continue;
      }
      if (t.topic_type === "context_specific" && !project.contextApprovedAt) {
        failed++;
        messages.push(`"${t.narrow_topic}": context-specific topic dropped (context layer not approved)`);
        continue;
      }
      if (ops.topicWords(t.narrow_topic) < 4) {
        messages.push(`"${t.narrow_topic}": too vague to be one clear article - skipped`);
        continue;
      }
      const twin = seen.find((x) => {
        const sim = textSimilarity(x.narrow, t.narrow_topic);
        return sim >= 0.85 || (x.primary === p.id && sim >= 0.7);
      });
      if (twin) {
        messages.push(`"${t.narrow_topic}": almost the same as ${twin.label} - skipped`);
        continue;
      }
      try {
        const res = await createTopic(ctx, project.id, {
          relationshipId: rel?.id ?? null,
          primaryEntityId: p.id,
          supportingEntityIds: sup.map((x) => x!.id),
          contextInstanceIds: t.context_instance_ids.map((c) => insts.find((i) => i.code.toUpperCase() === c.toUpperCase() && i.reviewStatus === "approved")?.id).filter(Boolean) as string[],
          topicType: t.topic_type,
          attribute: t.attribute,
          broadTopic: t.broad_topic,
          mediumTopic: t.medium_topic,
          narrowTopic: t.narrow_topic,
          searchIntent: t.preliminary_intent,
          buyerStage: t.buyer_stage,
          contentGenre: t.content_genre,
          topicDepth: t.topic_depth,
          contentRole: t.suggested_destination,
          anchorConcept: t.anchor_concept,
          reason: t.reason,
          promptLinks: t.related_prompt_ids.map((c) => ({ promptId: pByCode.get(c.toUpperCase()) ?? "", placement: "requires_review" })).filter((x) => x.promptId),
          source: meta.source,
          runId: String(job.params.runId ?? "") || null,
          relationshipSource: rel?.source ?? "",
        });
        if (res.id) {
          ok++;
          seen.push({ label: `"${t.narrow_topic}"`, narrow: t.narrow_topic, primary: p.id });
        } else messages.push(`"${t.narrow_topic}": ${res.skipped}`);
      } catch (e) {
        failed++;
        messages.push(`"${t.narrow_topic}": ${(e as Error).message}`);
      }
    }
    return { ok, failed, messages };
  },
};

async function promptTopicCandidates(ctx: Ctx, projectId: string, promptIds: string[]) {
  const pem = await ctx.db.select().from(s.promptEntityMappings).where(inArray(s.promptEntityMappings.promptId, promptIds));
  const active = await ctx.db
    .select()
    .from(s.topics)
    .where(and(eq(s.topics.projectId, projectId), notInArray(s.topics.reviewStatus, ACTIVE_EXCLUDED), isNull(s.topics.mergedIntoId)));
  const te = active.length ? await ctx.db.select().from(s.topicEntities).where(inArray(s.topicEntities.topicId, active.map((t) => t.id))) : [];
  const ps = await ctx.db.select().from(s.prompts).where(inArray(s.prompts.id, promptIds));
  return ps.map((p) => {
    const ents = new Set(pem.filter((m) => m.promptId === p.id).map((m) => m.clientEntityId));
    const scored = active
      .map((t) => {
        const tEnts = te.filter((x) => x.topicId === t.id).map((x) => x.clientEntityId);
        const overlap = tEnts.filter((x) => ents.has(x)).length;
        return { t, score: overlap * 2 + textSimilarity(p.promptText, t.narrowTopic) };
      })
      .filter((x) => x.score > 0.15)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);
    return { prompt: p, topics: scored.map((x) => x.t) };
  });
}

const promptTopicAssociation: Handler = {
  scope: "project",
  async listRecords(ctx, job) {
    const ps = await ctx.db
      .select({ id: s.prompts.id, st: s.prompts.mappingStatus })
      .from(s.prompts)
      .where(and(eq(s.prompts.projectId, job.projectId!), ne(s.prompts.duplicateStatus, "excluded"), inArray(s.prompts.mappingStatus, ["mapped", "mapped_with_new"])))
      .orderBy(s.prompts.code);
    let ids = ps.map((p) => p.id);
    if (job.mode === "missing_only" && ids.length) {
      const linked = new Set((await ctx.db.select({ p: s.topicPrompts.promptId }).from(s.topicPrompts).where(inArray(s.topicPrompts.promptId, ids))).map((x) => x.p));
      ids = ids.filter((id) => !linked.has(id));
    }
    return selectedOr(job, ids);
  },
  async buildInput(ctx, job, recordIds) {
    const { summary } = await projectContextSummary(ctx, job.projectId!);
    const cands = await promptTopicCandidates(ctx, job.projectId!, recordIds);
    return {
      sections: [
        ["project_context", summary],
        [
          "prompts_with_candidate_topics",
          cands.map((c) => ({
            prompt_id: c.prompt.code,
            prompt: c.prompt.promptText,
            prompt_type: c.prompt.promptType,
            candidate_topics: c.topics.map((t) => ({ topic_id: t.code, narrow: t.narrowTopic, medium: t.mediumTopic, type: t.topicType })),
          })),
        ],
      ],
    };
  },
  async apply(ctx, job, output, recordIds) {
    const v = validate(ops.promptTopicOut, output);
    const ps = await ctx.db.select().from(s.prompts).where(inArray(s.prompts.id, recordIds));
    const pByCode = new Map(ps.map((p) => [p.code.toUpperCase(), p]));
    const ts = await ctx.db.select().from(s.topics).where(and(eq(s.topics.projectId, job.projectId!), notInArray(s.topics.reviewStatus, ACTIVE_EXCLUDED)));
    const tByCode = new Map(ts.map((t) => [t.code.toUpperCase(), t]));
    let ok = 0,
      failed = 0;
    const messages: string[] = [];
    for (const r of v.results) {
      const p = pByCode.get(r.prompt_id.toUpperCase());
      if (!p) {
        failed++;
        continue;
      }
      for (const link of r.topic_ids) {
        const t = tByCode.get(link.topic_id.toUpperCase());
        if (!t) {
          messages.push(`${p.code}: unknown topic ${link.topic_id}`);
          continue;
        }
        await ctx.db
          .insert(s.topicPrompts)
          .values({ topicId: t.id, promptId: p.id, placement: link.placement, suggestedDestination: r.suggested_destination })
          .onConflictDoUpdate({ target: [s.topicPrompts.topicId, s.topicPrompts.promptId], set: { placement: link.placement, suggestedDestination: r.suggested_destination } });
      }
      ok++;
    }
    return { ok, failed, messages };
  },
};

const topicConsolidation: Handler = {
  scope: "project",
  async listRecords(ctx, job) {
    const cs = await ctx.db
      .select()
      .from(s.topicClusters)
      .where(and(eq(s.topicClusters.projectId, job.projectId!), eq(s.topicClusters.status, "pending")))
      .orderBy(s.topicClusters.code);
    let ids = cs.map((c) => c.id);
    if (job.mode === "missing_only") ids = cs.filter((c) => c.method !== "ai").map((c) => c.id);
    return selectedOr(job, ids);
  },
  async buildInput(ctx, job, recordIds) {
    const cs = await ctx.db.select().from(s.topicClusters).where(inArray(s.topicClusters.id, recordIds));
    const ms = await ctx.db.select().from(s.topicClusterMembers).where(inArray(s.topicClusterMembers.clusterId, recordIds));
    const ts = await ctx.db.select().from(s.topics).where(inArray(s.topics.id, [...new Set(ms.map((m) => m.topicId))]));
    const te = await ctx.db
      .select({ tid: s.topicEntities.topicId, name: s.clientEntities.name })
      .from(s.topicEntities)
      .innerJoin(s.clientEntities, eq(s.clientEntities.id, s.topicEntities.clientEntityId))
      .where(inArray(s.topicEntities.topicId, ts.map((t) => t.id)));
    return {
      sections: [
        [
          "groups",
          cs.map((c) => ({
            group_id: c.code,
            lexical_hint: c.kind,
            topics: ms
              .filter((m) => m.clusterId === c.id)
              .map((m) => ts.find((t) => t.id === m.topicId)!)
              .map((t) => ({ id: t.code, broad: t.broadTopic, medium: t.mediumTopic, narrow: t.narrowTopic, type: t.topicType, entities: te.filter((x) => x.tid === t.id).map((x) => x.name) })),
          })),
        ],
      ],
    };
  },
  async apply(ctx, job, output, recordIds) {
    const v = validate(ops.consolidationOut, output);
    const cs = await ctx.db.select().from(s.topicClusters).where(inArray(s.topicClusters.id, recordIds));
    const byCode = new Map(cs.map((c) => [c.code.toUpperCase(), c]));
    const ts = await ctx.db.select({ id: s.topics.id, code: s.topics.code }).from(s.topics).where(eq(s.topics.projectId, job.projectId!));
    let ok = 0,
      failed = 0;
    for (const r of v.results) {
      const c = byCode.get(r.group_id.toUpperCase());
      if (!c) {
        failed++;
        continue;
      }
      const parent = r.parent_topic_id ? ts.find((t) => t.code.toUpperCase() === r.parent_topic_id.toUpperCase()) : undefined;
      await ctx.db
        .update(s.topicClusters)
        .set({
          kind: r.classification,
          method: "ai",
          reasoning: `AI (semantic comparison, not SERP overlap): ${r.reasoning} | Earlier signal: ${c.reasoning}`,
          proposedTopic: { ...(c.proposedTopic ?? {}), ...(r.proposed_narrow_topic ? { narrowTopic: r.proposed_narrow_topic } : {}), ...(r.proposed_medium_topic ? { mediumTopic: r.proposed_medium_topic } : {}), parentTopicId: parent?.id ?? null },
        })
        .where(eq(s.topicClusters.id, c.id));
      ok++;
    }
    return { ok, failed, messages: [] };
  },
};

const intentRouting: Handler = {
  scope: "project",
  async listRecords(ctx, job) {
    const ts = await ctx.db
      .select()
      .from(s.topics)
      .where(and(eq(s.topics.projectId, job.projectId!), inArray(s.topics.reviewStatus, ["candidate", "needs_review"])))
      .orderBy(s.topics.code);
    let ids = ts.map((t) => t.id);
    if (job.mode === "missing_only") ids = ts.filter((t) => t.searchIntent === "requires_review" || !t.buyerStage).map((t) => t.id);
    return selectedOr(job, ids);
  },
  async buildInput(ctx, job, recordIds) {
    const { summary, industry } = await projectContextSummary(ctx, job.projectId!);
    const ts = await ctx.db.select().from(s.topics).where(inArray(s.topics.id, recordIds));
    return {
      sections: [
        ["project_context", summary],
        ["journey_stages", industry?.journeyStages?.length ? industry.journeyStages : ["Awareness", "Research", "Evaluation", "Due Diligence", "Purchase", "Post-Purchase"]],
        ["destination_types", ops.DESTINATIONS],
        ["topics", ts.map((t) => ({ id: t.code, broad: t.broadTopic, medium: t.mediumTopic, narrow: t.narrowTopic, type: t.topicType }))],
      ],
    };
  },
  async apply(ctx, job, output, recordIds) {
    const v = validate(ops.intentRoutingOut, output);
    const ts = await ctx.db.select().from(s.topics).where(inArray(s.topics.id, recordIds));
    const byCode = new Map(ts.map((t) => [t.code.toUpperCase(), t]));
    let ok = 0,
      failed = 0;
    for (const r of v.results) {
      const t = byCode.get(r.topic_id.toUpperCase());
      if (!t || t.reviewStatus === "approved_for_export") {
        failed += t ? 0 : 1;
        continue;
      }
      await ctx.db
        .update(s.topics)
        .set({ searchIntent: r.preliminary_intent, buyerStage: r.buyer_stage || t.buyerStage, contentRole: r.suggested_destination, updatedAt: new Date(), version: t.version + 1 })
        .where(eq(s.topics.id, t.id));
      await ctx.db.insert(s.topicReviewHistory).values({ topicId: t.id, action: "intent_routing", snapshot: { reason: r.reason, intent: r.preliminary_intent }, changedBy: ctx.userId });
      ok++;
    }
    return { ok, failed, messages: [] };
  },
};

/** Active topics with their primary entity, ordered so related topics sit next to each other. */
async function activeTopicsByEntity(ctx: Ctx, projectId: string) {
  const ts = (await ctx.db.select().from(s.topics).where(eq(s.topics.projectId, projectId))).filter((t) => !ACTIVE_EXCLUDED.includes(t.reviewStatus) && !t.mergedIntoId);
  const ents = ts.length ? await ctx.db.select().from(s.clientEntities).where(inArray(s.clientEntities.id, [...new Set(ts.map((t) => t.primaryEntityId))])) : [];
  const ent = new Map(ents.map((e) => [e.id, e]));
  return ts
    .map((t) => ({ t, e: ent.get(t.primaryEntityId) }))
    .sort((a, b) => (a.e?.familyName ?? "").localeCompare(b.e?.familyName ?? "") || (a.e?.name ?? "").localeCompare(b.e?.name ?? "") || a.t.code.localeCompare(b.t.code));
}

/**
 * Topics compared per window of DUP_WINDOW, ordered by entity family so look-alikes share a window;
 * windows overlap by half so a pair at a window edge is still seen together.
 */
// small enough that the model can compare every pair carefully and still answer inside free-tier limits
const DUP_WINDOW = 50;
function dupWindows(n: number) {
  if (n <= DUP_WINDOW) return n >= 2 ? [[0, n]] : [];
  const out: number[][] = [];
  for (let start = 0; start < n; start += DUP_WINDOW / 2) {
    out.push([start, Math.min(n, start + DUP_WINDOW)]);
    if (start + DUP_WINDOW >= n) break;
  }
  return out;
}

const topicDuplicates: Handler = {
  scope: "project",
  async listRecords(ctx, job) {
    const n = (await activeTopicsByEntity(ctx, job.projectId!)).length;
    return dupWindows(n).map(([a, b]) => `window:${a}-${b}`);
  },
  async buildInput(ctx, job, recordIds) {
    const { summary } = await projectContextSummary(ctx, job.projectId!);
    const all = await activeTopicsByEntity(ctx, job.projectId!);
    const [a, b] = recordIds[0].replace("window:", "").split("-").map(Number);
    return {
      sections: [
        ["project", { client: summary.client, project: summary.project, city: summary.city, country: summary.country }],
        ["topics", all.slice(a, b).map(({ t, e }) => ({ id: t.code, topic: t.narrowTopic, entity: e?.name ?? "" }))],
      ],
      maxOutputTokens: 8000,
    };
  },
  async apply(ctx, job, output) {
    const v = validate(ops.topicDuplicatesOut, output);
    const all = await activeTopicsByEntity(ctx, job.projectId!);
    const byCode = new Map(all.map(({ t }) => [t.code.toUpperCase(), t]));
    let ok = 0,
      failed = 0;
    const messages: string[] = [];
    for (const g of v.groups) {
      const members = [...new Set(g.topic_ids.map((c) => byCode.get(c.toUpperCase())).filter(Boolean))] as Array<typeof s.topics.$inferSelect>;
      if (members.length < 2) {
        failed++;
        messages.push(`Group skipped - unknown or inactive topics: ${g.topic_ids.join(", ")}`);
        continue;
      }
      const keep = byCode.get(g.keep_topic_id.toUpperCase()) ?? members[0];
      const added = await addTopicGroup(ctx, job.projectId!, { kind: g.kind, members: members.map((m) => m.id), keep, reasoning: `AI: ${g.reason}` });
      if (added) ok++;
    }
    return { ok, failed, messages };
  },
};

const QUALITY_MARK = "AI check:";
const topicQuality: Handler = {
  scope: "project",
  async listRecords(ctx, job) {
    const all = await activeTopicsByEntity(ctx, job.projectId!);
    let ids = all.map(({ t }) => t.id);
    if (job.mode === "missing_only") ids = all.filter(({ t }) => !t.notes.includes(QUALITY_MARK)).map(({ t }) => t.id);
    return selectedOr(job, ids);
  },
  async buildInput(ctx, job, recordIds) {
    const { summary, client } = await projectContextSummary(ctx, job.projectId!);
    const ts = await ctx.db.select().from(s.topics).where(inArray(s.topics.id, recordIds));
    const te = await ctx.db.select().from(s.topicEntities).where(inArray(s.topicEntities.topicId, recordIds));
    const ents = await ctx.db.select().from(s.clientEntities).where(inArray(s.clientEntities.id, [...new Set([...ts.map((t) => t.primaryEntityId), ...te.map((x) => x.clientEntityId)])]));
    const ent = new Map(ents.map((e) => [e.id, e]));
    const approved = await approvedEntities(ctx.db, client.id);
    return {
      sections: [
        ["business_and_project", summary],
        ["entities", approved.map((e) => e.name)],
        [
          "topics",
          ts
            .sort((a, b) => a.code.localeCompare(b.code))
            .map((t) => ({
              id: t.code,
              topic: t.narrowTopic,
              section_of: t.mediumTopic,
              primary_entity: `${ent.get(t.primaryEntityId)?.name ?? ""}: ${(ent.get(t.primaryEntityId)?.definition ?? "").slice(0, 140)}`,
              other_entities: te.filter((x) => x.topicId === t.id && x.clientEntityId !== t.primaryEntityId).map((x) => ent.get(x.clientEntityId)?.name ?? ""),
              intent: t.searchIntent,
            })),
        ],
      ],
    };
  },
  async apply(ctx, job, output, recordIds) {
    const v = validate(ops.topicQualityOut, output);
    const ts = await ctx.db.select().from(s.topics).where(inArray(s.topics.id, recordIds));
    const byCode = new Map(ts.map((t) => [t.code.toUpperCase(), t]));
    let ok = 0,
      failed = 0,
      flagged = 0,
      flaggedApproved = 0;
    for (const r of v.results) {
      const t = byCode.get(r.topic_id.toUpperCase());
      if (!t) {
        failed++;
        continue;
      }
      const kept = t.notes
        .split("\n")
        .filter((l) => !l.startsWith(QUALITY_MARK))
        .join("\n")
        .trim();
      const line = r.verdict === "good" ? `${QUALITY_MARK} ok` : `${QUALITY_MARK} ${r.verdict.replace(/_/g, " ")} - ${r.reason || "no reason given"}${r.better_entity ? ` (better entity: ${r.better_entity})` : ""}`;
      const set: Partial<typeof s.topics.$inferInsert> = { notes: [kept, line].filter(Boolean).join("\n"), updatedAt: new Date() };
      if (r.verdict !== "good") {
        flagged++;
        // reviewed decisions are never changed: approved topics only get the note
        if (t.reviewStatus === "candidate") set.reviewStatus = "needs_review";
        else if (t.reviewStatus === "approved_for_export") flaggedApproved++;
      }
      await ctx.db.update(s.topics).set(set).where(eq(s.topics.id, t.id));
      await ctx.db.insert(s.topicReviewHistory).values({ topicId: t.id, action: "ai_quality_check", snapshot: { verdict: r.verdict, reason: r.reason, better_entity: r.better_entity }, changedBy: ctx.userId });
      ok++;
    }
    const messages = flagged ? [`${flagged} topic(s) flagged - see the Notes column${flaggedApproved ? `; ${flaggedApproved} of them were already approved and keep their status` : ""}.`] : [];
    return { ok, failed, messages };
  },
};

export const HANDLERS: Record<OperationId, Handler> = {
  topic_duplicates: topicDuplicates,
  topic_quality: topicQuality,
  business_context: businessContext,
  entity_families: entityFamilies,
  entity_library: entityLibrary,
  client_entities: clientEntitiesGen,
  attribute_generation: attributeGeneration,
  entity_dedup: entityDedup,
  decision_variables: decisionVariables,
  variable_mapping: variableMapping,
  prompt_mapping: promptMapping,
  new_entity_refine: newEntityRefine,
  context_candidates: contextCandidates,
  context_applicability: contextApplicability,
  relationship_generation: relationshipGeneration,
  topic_generation: topicGeneration,
  prompt_topic_association: promptTopicAssociation,
  topic_consolidation: topicConsolidation,
  intent_routing: intentRouting,
};

export { sql };
