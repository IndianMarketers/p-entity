/**
 * End-to-end workflow through the service layer using the MANUAL structured AI import path
 * (identical appliers/validation as live AI jobs). Covers entity, prompt, context, relationship,
 * topic, consolidation and export rules.
 */
import { describe, it, expect, beforeAll } from "vitest";
import ExcelJS from "exceljs";
import { eq } from "drizzle-orm";
import { testDb, makeWorkspace, realEstateSetup } from "./helpers";
import type { Ctx } from "@/server/access";
import * as jobs from "@/server/jobs";
import * as ents from "@/server/services/entities";
import * as pr from "@/server/services/prompts";
import * as cx from "@/server/services/context";
import * as rel from "@/server/services/relationships";
import * as tp from "@/server/services/topics";
import * as wt from "@/server/services/weighting";
import * as libs from "@/server/services/libraries";
import * as st from "@/server/services/settings";
import { buildWorkbook, SHEET_KEYS } from "@/server/services/export";
import { projectStages, projectMetrics } from "@/server/services/dashboard";
import * as s from "@/db/schema";

let ctx: Ctx;
let S: Awaited<ReturnType<typeof realEstateSetup>>;
const code = (name: string) => S.byName[name].code;

describe("P-Entity workflow (manual AI import path)", () => {
  beforeAll(async () => {
    const db = await testDb();
    ctx = await makeWorkspace(db);
    S = await realEstateSetup(ctx);
    await pr.upsertDisambiguation(ctx, S.clientId, { term: "Marina", treatment: "project_name", mappedClientEntityId: S.byName["Real Estate Project"].id });
    await pr.importPrompts(
      ctx,
      S.projectId,
      [
        "What should I check before buying land in Nagpur?",
        "Is land better than gold?",
        "What is the price of a 1,000 sq. ft. plot in Nagpur?",
        "How does road width affect plot construction?",
        "Give me more details about it.",
        "Codename Nagpur Marina project price.",
        "How does road width affect plot construction?",
      ].map((p, i) => ({ rowNumber: i + 2, data: { prompt: p, keyword: "", location: i % 2 ? "" : "Nagpur" } })),
      { filename: "p.csv", sheet: "", mapping: {} },
    );
  });

  it("preserves every prompt row and flags exact duplicates without removing them", async () => {
    const ps = await pr.listPrompts(ctx, S.projectId);
    expect(ps).toHaveLength(7);
    expect(ps[2].promptText).toBe("What is the price of a 1,000 sq. ft. plot in Nagpur?");
    expect(ps.filter((p) => p.duplicateStatus === "exact_duplicate")).toHaveLength(1);
  });

  it("manual prompt includes untrusted-data wrapping and the catalog", async () => {
    const m = await jobs.manualPrompt(ctx, { operation: "prompt_mapping", projectId: S.projectId, mode: "missing_only" });
    expect(m.user).toContain('<data name="approved_entity_catalog">');
    expect(m.system).toMatch(/UNTRUSTED DATA/);
    expect(m.recordIds.length).toBeGreaterThan(0);
  });

  it("maps prompts: multiple entities, new entity candidate, context-dependent and project names", async () => {
    const ps = await pr.listPrompts(ctx, S.projectId);
    const P = (i: number) => ps[i].code;
    const response = {
      results: [
        { prompt_id: P(0), status: "mapped", existing_entities: [{ entity_id: code("Land"), reason: "" }, { entity_id: code("Due Diligence"), reason: "" }], locations: ["Nagpur"] },
        {
          prompt_id: P(1),
          status: "mapped",
          existing_entities: [{ entity_id: code("Land"), reason: "" }, { entity_id: code("Property Investment"), reason: "" }],
          attributes: [{ name: "Investment comparison", entity_id: code("Land"), is_new: true }],
          new_entities: [{ name: "Gold Investment", definition: "Gold as an asset class", family: "Pricing and Investment", reason_distinct: "Different asset" }],
        },
        { prompt_id: P(2), status: "mapped", existing_entities: [{ entity_id: code("Plot"), reason: "" }, { entity_id: code("Property Market Pricing"), reason: "" }], attributes: [{ name: "Size", entity_id: code("Plot") }, { name: "Price", entity_id: code("Plot") }], locations: ["Nagpur"] },
        { prompt_id: P(3), status: "mapped", existing_entities: [{ entity_id: code("Road Width"), reason: "" }, { entity_id: code("Buildability"), reason: "" }, { entity_id: "E999", reason: "hallucinated" }] },
        { prompt_id: P(4), status: "requires_previous_context", existing_entities: [{ entity_id: code("Land"), reason: "guess" }] },
        { prompt_id: P(5), status: "mapped", existing_entities: [], project_names: ["Codename Nagpur Marina"], new_entities: [{ name: "Marina", definition: "Marina infrastructure" }] },
      ],
    };
    const recordIds = ps.slice(0, 6).map((p) => p.id);
    const r = await jobs.manualApply(ctx, { operation: "prompt_mapping", projectId: S.projectId, recordIds, responseText: "Here you go:\n```json\n" + JSON.stringify(response) + "\n```" });
    expect(r.ok).toBe(6);
    const after = await pr.listPrompts(ctx, S.projectId);
    expect(after[0].entities.map((e) => e.name).sort()).toEqual(["Due Diligence", "Land"]);
    expect(after[1].mappingStatus).toBe("mapped_with_new");
    expect(after[3].entities.map((e) => e.name)).not.toContain(undefined);
    expect(after[3].mappingReasoning).toMatch(/E999/);
    expect(after[4].mappingStatus).toBe("requires_previous_context");
    expect(after[4].entities).toHaveLength(0);
    expect(after[5].entities.map((e) => e.name)).toEqual(["Real Estate Project"]);
    const cands = await pr.listCandidates(ctx, S.clientId);
    expect(cands.map((c) => c.name)).toEqual(["Gold Investment"]); // Marina blocked by dictionary
    expect(after[0].promptText).toBe("What should I check before buying land in Nagpur?");
  });

  it("rejects pasted output that fails schema validation", async () => {
    await expect(jobs.manualApply(ctx, { operation: "prompt_mapping", projectId: S.projectId, recordIds: [], responseText: '{"results":[{"prompt_id":1}]}' })).rejects.toThrow(/schema/);
  });

  it("new entities require review; rejected candidates never reach topics", async () => {
    const [gold] = await pr.listCandidates(ctx, S.clientId);
    await pr.resolveCandidate(ctx, S.clientId, gold.id, "reject");
    const all = await ents.listClientEntities(ctx, S.clientId);
    expect(all.find((e) => e.name === "Gold Investment")).toBeUndefined();
    await pr.resolveCandidate(ctx, S.clientId, gold.id, "reopen");
    await pr.resolveCandidate(ctx, S.clientId, gold.id, "approve_entity");
    const g = (await ents.listClientEntities(ctx, S.clientId)).find((e) => e.name === "Gold Investment")!;
    expect(g.status).toBe("approved");
    expect(g.source).toBe("prompt_discovery");
    const m = await wt.weightingMatrix(ctx, S.clientId);
    expect(m!.rows.find((r) => r.entity.id === g.id)!.result.isComplete).toBe(false); // needs weighting review
  });

  it("excluded entities stay in the master library and can be restored", async () => {
    const airport = S.byName["Airport"];
    await ents.setEntityStatus(ctx, S.clientId, [airport.id], "exclude", "Not relevant");
    const master = await libs.masterEntitiesWithDetail(ctx, S.versionId);
    expect(master.find((m) => m.name === "Airport")).toBeTruthy();
    await ents.setEntityStatus(ctx, S.clientId, [airport.id], "restore");
    expect((await ents.listClientEntities(ctx, S.clientId)).find((e) => e.id === airport.id)!.status).toBe("pending");
    await ents.setEntityStatus(ctx, S.clientId, [airport.id], "approve");
    const hist = await ents.entityHistory(ctx, S.clientId, airport.id);
    expect(hist.map((h) => h.action)).toEqual(expect.arrayContaining(["excluded", "restored", "approved"]));
  });

  it("published master versions are immutable", async () => {
    await expect(libs.addMasterEntities(ctx, S.versionId, [{ name: "X" }])).rejects.toThrow(/immutable/);
  });

  it("AI dedup suggestions are never applied automatically", async () => {
    await jobs.manualApply(ctx, {
      operation: "entity_dedup",
      clientId: S.clientId,
      recordIds: ["Property Documentation"],
      responseText: JSON.stringify({ suggestions: [{ kind: "remove", entity_ids: [code("Encumbrance")], reasoning: "test" }] }),
    });
    expect((await ents.listClientEntities(ctx, S.clientId)).find((e) => e.name === "Encumbrance")!.status).toBe("approved");
    const sugg = await ents.listSuggestions(ctx, S.clientId);
    expect(sugg[0].status).toBe("pending");
    await ents.resolveSuggestion(ctx, S.clientId, sugg[0].id, "reject");
  });

  it("duplicate check sends the whole entity list in one prompt (cross-family duplicates)", async () => {
    const m = await jobs.manualPrompt(ctx, { operation: "entity_dedup", clientId: S.clientId, mode: "full" });
    expect(m.remaining).toBe(0);
    expect(m.recordIds).toHaveLength(1);
    // entities from different families are in the same prompt
    expect(m.user).toContain('"Encumbrance"');
    expect(m.user).toContain('"Airport"');
    // a suggestion that pairs entities from two families, with labelled IDs, is accepted
    const r = await jobs.manualApply(ctx, {
      operation: "entity_dedup",
      clientId: S.clientId,
      recordIds: m.recordIds,
      responseText: JSON.stringify({ suggestions: [{ kind: "Duplicate", entity_ids: [`${code("Property Title")} (Property Title)`, code("Ownership")], reasoning: "overlap test" }] }),
    });
    expect(r.ok).toBe(1);
    const sugg = (await ents.listSuggestions(ctx, S.clientId)).find((x) => x.reasoning === "overlap test")!;
    expect(sugg.kind).toBe("duplicate_warning");
    await ents.resolveSuggestion(ctx, S.clientId, sugg.id, "reject");
  });

  it("attribute paste: clear 'nothing left' error, and Next batch skips batches already done", async () => {
    // give every entity an attribute so "only items not done yet" has nothing left
    const all = await ents.listClientEntities(ctx, S.clientId);
    const live = all.filter((e) => e.status === "approved" || e.status === "pending");
    for (const e of live) await ctx.db.insert(s.entityAttributes).values({ clientEntityId: e.id, name: "Test attr", status: "pending", source: "manual" });
    const err = await jobs.manualPrompt(ctx, { operation: "attribute_generation", clientId: S.clientId, mode: "missing_only" }).catch((e) => e);
    expect(err.message).toMatch(/already has an AI result/);
    expect(err.details).toMatchObject({ reason: "nothing_to_process" });
    // "redo all" with small batches: Next batch moves forward because done batches are skipped
    await st.saveAiSettings(ctx, { batchSize: 5 });
    try {
      const first = await jobs.manualPrompt(ctx, { operation: "attribute_generation", clientId: S.clientId, mode: "full" });
      expect(first.recordIds).toHaveLength(5);
      expect(first.recordIds.length + first.remaining).toBe(live.length);
      const second = await jobs.manualPrompt(ctx, { operation: "attribute_generation", clientId: S.clientId, mode: "full", skipRecordIds: first.recordIds });
      expect(second.recordIds.some((id) => first.recordIds.includes(id))).toBe(false);
      expect(second.remaining).toBe(first.remaining - second.recordIds.length);
    } finally {
      await st.saveAiSettings(ctx, { batchSize: 20 });
    }
  });

  it("AI variable mapping never overwrites user-reviewed values", async () => {
    const vid = S.fwVersion;
    const land = S.byName["Land"];
    const vars = (await wt.weightingMatrix(ctx, S.clientId))!.version.variables;
    await wt.setMappings(ctx, S.clientId, vid, [{ entityId: land.id, variableId: vars[0].id, value: "no" }]);
    await jobs.manualApply(ctx, {
      operation: "variable_mapping",
      clientId: S.clientId,
      recordIds: [land.id],
      params: { frameworkVersionId: vid },
      responseText: JSON.stringify({ results: [{ entity_id: land.code, mappings: vars.map((v) => ({ variable_id: v.code, applicable: true, reason: "r" })) }] }),
    });
    const row = (await wt.weightingMatrix(ctx, S.clientId))!.rows.find((r) => r.entity.id === land.id)!;
    expect(row.mappings[vars[0].id].value).toBe("no");
    expect(row.mappings[vars[1].id].value).toBe("yes");
    expect(row.result.weightedCoverage).toBe(84);
    // restoring an entity earlier re-opened the entity set; final weighting needs it approved again
    await expect(wt.approveResults(ctx, S.clientId, vid, [land.id])).rejects.toThrow(/entity set/);
    await ents.approveEntitySet(ctx, S.clientId);
    await expect(wt.approveResults(ctx, S.clientId, vid, [land.id])).rejects.toThrow(/not been reviewed/);
    await wt.confirmMappings(ctx, S.clientId, vid, [land.id]);
    await wt.approveResults(ctx, S.clientId, vid, [land.id]);
  });

  it("context applicability does not delete entities; multiple contexts can reference one entity", async () => {
    const coastal = await ents.addClientEntity(ctx, S.clientId, { name: "Coastal Regulation", familyName: "Legal and Regulatory" }, "approved");
    await cx.setApplicability(ctx, S.projectId, [{ entityId: coastal.id, applicability: "not_applicable", reason: "Inland city" }]);
    expect((await ents.listClientEntities(ctx, S.clientId)).find((e) => e.id === coastal.id)!.status).toBe("approved");
    const hub = S.byName["Employment Hub"];
    await cx.upsertInstance(ctx, S.projectId, { clientEntityId: hub.id, name: "MIHAN", contextType: "geography" });
    await cx.upsertInstance(ctx, S.projectId, { clientEntityId: hub.id, name: "Butibori MIDC", contextType: "geography" });
    const st = await cx.contextState(ctx, S.projectId);
    expect(st.instances.filter((i) => i.clientEntityId === hub.id)).toHaveLength(2);
    expect(st.instances.every((i) => i.verificationStatus === "requires_verification")).toBe(true);
  });

  it("AI context candidates cannot attach fabricated source URLs", async () => {
    const r = await jobs.manualApply(ctx, {
      operation: "context_candidates",
      projectId: S.projectId,
      recordIds: ["Infrastructure and Connectivity"],
      responseText: JSON.stringify({ instances: [{ entity_id: code("Airport"), name: "Dr. Babasaheb Ambedkar International Airport", source_url: "https://made-up.example/airport", claim: "x" }] }),
    });
    expect(r.messages.join(" ")).toMatch(/discarded unsupported source URL/);
    const st = await cx.contextState(ctx, S.projectId);
    const inst = st.instances.find((i) => i.name.startsWith("Dr. Babasaheb"))!;
    expect(inst.sources).toHaveLength(0);
    expect(inst.verificationStatus).toBe("requires_verification");
  });

  it("context-specific topics require an approved context layer", async () => {
    const r = await rel.createRelationship(ctx, S.projectId, {
      primaryEntityId: S.byName["Plot"].id,
      supportingEntityIds: [S.byName["Road Width"].id, S.byName["FSI"].id, S.byName["Setbacks"].id],
      attribute: "Buildability",
      relationshipType: "influences",
      description: "Road width, FSI and setbacks determine what can be built",
      source: "manual",
    });
    await expect(
      tp.createTopic(ctx, S.projectId, { primaryEntityId: S.byName["Plot"].id, topicType: "context_specific", broadTopic: "a", mediumTopic: "b", narrowTopic: "c", relationshipId: r.id }),
    ).rejects.toThrow(/context layer/);
  });

  it("approves context + relationships and generates topics with validated IDs", async () => {
    const st = await cx.contextState(ctx, S.projectId);
    await cx.setInstanceReview(ctx, S.projectId, st.instances.map((i) => i.id), "approved");
    await cx.setApplicability(ctx, S.projectId, st.applicability.filter((a) => !a.reviewed).map((a) => ({ entityId: a.entity.id, applicability: "applicable" })));
    await cx.approveContextLayer(ctx, S.projectId);
    await rel.createRelationship(ctx, S.projectId, {
      primaryEntityId: S.byName["Property Title"].id,
      supportingEntityIds: [S.byName["Ownership"].id, S.byName["Land Record"].id, S.byName["Encumbrance"].id],
      attribute: "Verification",
      relationshipType: "verified_through",
      description: "Title verification",
      source: "manual",
    });
    await rel.approveRelationshipLayer(ctx, S.projectId);
    const rels = await rel.listRelationships(ctx, S.projectId);
    const ps = await pr.listPrompts(ctx, S.projectId);
    const resp = {
      topics: [
        {
          relationship_id: rels[0].code,
          primary_entity_id: code("Plot"),
          supporting_entity_ids: [code("Road Width"), code("FSI"), code("Setbacks"), code("Road Width")],
          context_instance_ids: [],
          topic_type: "context_specific",
          attribute: "Buildability",
          broad_topic: "Plot Buying",
          medium_topic: "Residential Plot Buildability",
          narrow_topic: "How Plot Size, Road Width and FSI Affect What You Can Build in Nagpur",
          preliminary_intent: "informational",
          buyer_stage: "Evaluation",
          content_genre: "Buildability",
          topic_depth: "cluster",
          suggested_destination: "supporting_blog",
          related_prompt_ids: [ps[3].code],
          reason: "Local rules shape buildability",
        },
        {
          relationship_id: rels[1].code,
          primary_entity_id: code("Property Title"),
          supporting_entity_ids: [code("Ownership"), code("Land Record"), code("Encumbrance")],
          topic_type: "generic",
          broad_topic: "Land Due Diligence",
          medium_topic: "Property Title and Ownership Verification",
          narrow_topic: "How to Verify Property Title and Ownership Before Buying Land",
          preliminary_intent: "informational",
          buyer_stage: "Due Diligence",
          content_genre: "Legal",
          topic_depth: "focused",
          suggested_destination: "supporting_blog",
          reason: "Ownership risk",
        },
        {
          relationship_id: rels[1].code,
          primary_entity_id: code("Property Title"),
          supporting_entity_ids: [code("Ownership")],
          topic_type: "generic",
          broad_topic: "Land Due Diligence",
          medium_topic: "Property Title and Ownership Verification",
          narrow_topic: "How to Verify Property Title and Ownership Before Buying a Plot",
          reason: "Near duplicate",
        },
        { primary_entity_id: "E999", topic_type: "generic", broad_topic: "x", medium_topic: "y", narrow_topic: "z", reason: "bad id" },
      ],
    };
    const r = await jobs.manualApply(ctx, { operation: "topic_generation", projectId: S.projectId, recordIds: rels.map((x) => x.id), responseText: JSON.stringify(resp) });
    // the AI's "...buying land" / "...buying a plot" twin is one article: only the first is kept
    expect(r.ok).toBe(2);
    expect(r.failed).toBe(1);
    expect(r.messages.some((m) => /Buying a Plot.*almost the same as/.test(m))).toBe(true);
    // a person can still add a near-twin by hand; consolidation (below) then suggests merging them
    await tp.createTopic(ctx, S.projectId, {
      relationshipId: rels[1].id,
      primaryEntityId: S.byName["Property Title"].id,
      supportingEntityIds: [S.byName["Ownership"].id],
      topicType: "generic",
      broadTopic: "Land Due Diligence",
      mediumTopic: "Property Title and Ownership Verification",
      narrowTopic: "How to Verify Property Title and Ownership Before Buying a Plot",
      reason: "Near duplicate",
      source: "manual",
    });
    // the topic prompt carries the company's customers, the decision factors each entity answers
    // "Yes" to, and the topics that already exist (so the AI does not repeat them)
    const prompt = await jobs.manualPrompt(ctx, { operation: "topic_generation", projectId: S.projectId, mode: "full" });
    expect(prompt.user).toContain('<data name="business_profile">');
    expect(prompt.user).toContain('<data name="decision_factors">');
    expect(prompt.user).toContain("decision_factors_yes");
    expect(prompt.user).toMatch(/<data name="existing_topics">[\s\S]*Before Buying Land/);
    expect(prompt.system).toContain("phrased the way those people actually search");
    const topics = await tp.listTopics(ctx, S.projectId);
    const t0 = topics.find((t) => t.narrowTopic.startsWith("How Plot Size"))!;
    expect(t0.entityCount).toBe(4); // unique IDs
    expect(t0.broadTopic).toBe("Plot Buying");
    expect(t0.prompts[0].text).toBe("How does road width affect plot construction?");
    expect(t0.reviewStatus).toBe("candidate");
  });

  it("consolidation suggests merges and preserves lineage; approved topics survive regeneration", async () => {
    const res = await tp.computeClusters(ctx, S.projectId, { threshold: 0.5 });
    expect(res.clustersCreated).toBeGreaterThan(0);
    const clusters = await tp.listClusters(ctx, S.projectId);
    const c = clusters.find((x) => x.members.every((m) => m.narrowTopic.includes("Verify Property Title")))!;
    expect(c).toBeTruthy();
    const { resultTopicId } = await tp.resolveCluster(ctx, S.projectId, c.id, "merge", { narrowTopic: "How to Verify Property Title and Ownership Before Buying Land or a Plot" });
    const all = await tp.listTopics(ctx, S.projectId, { includeInactive: true });
    const merged = all.find((t) => t.id === resultTopicId)!;
    expect(merged.lineage.sort()).toEqual(c.members.map((m) => m.id).sort());
    expect(all.filter((t) => t.mergedIntoId === resultTopicId)).toHaveLength(2); // originals kept
    await tp.setTopicReview(ctx, S.projectId, [merged.id], "approved_for_export");
    const n = await tp.supersedeCandidates(ctx, S.projectId, {});
    expect(n).toBeGreaterThanOrEqual(1);
    const after = await tp.listTopics(ctx, S.projectId, { includeInactive: true });
    expect(after.find((t) => t.id === merged.id)!.reviewStatus).toBe("approved_for_export");
  });

  it("exports a complete workbook with formulas and blank manual SEO columns", async () => {
    const { buffer } = await buildWorkbook(ctx, S.projectId);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as never);
    expect(wb.worksheets.map((w) => w.name)).toEqual([...SHEET_KEYS]);
    const w5 = wb.getWorksheet("05 Entity Weighting")!;
    const header = (w5.getRow(1).values as string[]).slice(1);
    const wIdx = header.indexOf("Weighted Decision Coverage %") + 1;
    const landRow = w5.getRows(2, w5.rowCount)!.find((r) => r.getCell(3).value === "Land")!;
    const cell = landRow.getCell(wIdx);
    expect((cell.value as { formula: string }).formula).toContain("IF(");
    expect((cell.value as { result: number }).result).toBeCloseTo(0.84, 5);
    expect(cell.numFmt).toBe("0.00%");
    const seo = wb.getWorksheet("13 Manual SEO Validation")!;
    expect(seo.rowCount).toBeGreaterThanOrEqual(2);
    for (let c = 3; c <= 13; c++) expect(seo.getRow(2).getCell(c).value ?? "").toBe("");
    const final = wb.getWorksheet("12 Final Topics")!;
    expect(String(final.getRow(2).getCell(17).value)).toContain("Verify Property Title");
  });

  it("dashboard metrics and stage statuses are computed from data", async () => {
    const m = await projectMetrics(ctx, S.projectId);
    expect(m.counts.approvedForExport).toBe(1);
    expect(m.coverage.promptMapping.denominator).toBeGreaterThan(0);
    const stages = await projectStages(ctx, S.projectId);
    expect(stages.find((x) => x.key === "decision_variables")!.status).toBe("approved");
    expect(stages.find((x) => x.key === "context_mapping")!.status).toMatch(/approved|outdated/);
  });

  it("no topic references a non-approved entity", async () => {
    const te = await ctx.db.select({ st: s.clientEntities.status }).from(s.topicEntities).innerJoin(s.clientEntities, eq(s.clientEntities.id, s.topicEntities.clientEntityId));
    expect(te.every((x) => x.st === "approved")).toBe(true);
  });
});
