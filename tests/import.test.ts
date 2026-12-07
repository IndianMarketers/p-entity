import { describe, it, expect, beforeAll } from "vitest";
import ExcelJS from "exceljs";
import { parseXlsx, parseCsv } from "@/lib/import/parse";
import { IMPORT_SPECS, autoMapColumns, applyMapping, detectVariableColumns, parseYesNo } from "@/lib/import/specs";
import { testDb, makeWorkspace, realEstateSetup } from "./helpers";
import type { Ctx } from "@/server/access";
import * as pr from "@/server/services/prompts";
import * as ents from "@/server/services/entities";
import * as wt from "@/server/services/weighting";
import * as libs from "@/server/services/libraries";
import * as cx from "@/server/services/context";
import * as tp from "@/server/services/topics";
import * as rel from "@/server/services/relationships";
import * as clients from "@/server/services/clients";

describe("parsing & flexible column mapping", () => {
  it("parses XLSX with header detection and formula results", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Prompts");
    ws.addRow([]);
    ws.addRow(["KW", "Prompt", "City", "Notes"]);
    ws.addRow(["plots nagpur", "What should I check before buying land in Nagpur?", "Nagpur", { formula: "1+1", result: 2 }]);
    ws.addRow(["", "", "", ""]);
    ws.addRow(["gold", "Is land better than gold?", "", ""]);
    const sheets = await parseXlsx(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(sheets[0].headers).toEqual(["KW", "Prompt", "City", "Notes"]);
    expect(sheets[0].rows).toHaveLength(2);
    expect(sheets[0].rowNumbers).toEqual([3, 5]);
    expect(sheets[0].rows[0].Notes).toBe("2");
    const map = autoMapColumns(IMPORT_SPECS.prompts, sheets[0].headers);
    expect(map).toEqual({ keyword: "KW", prompt: "Prompt", location: "City" }); // extra columns are simply ignored
    expect(applyMapping(sheets[0].rows[0], map).prompt).toBe("What should I check before buying land in Nagpur?");
  });
  it("parses CSV with BOM, quotes and duplicate headers", () => {
    const s = parseCsv('﻿Keyword,Prompt,Prompt\n"a, b","He said ""hi""",x\n');
    expect(s.headers).toEqual(["Keyword", "Prompt", "Prompt (2)"]);
    expect(s.rows[0].Keyword).toBe("a, b");
    expect(s.rows[0].Prompt).toBe('He said "hi"');
  });
  it("detects variable columns and Yes/No values", () => {
    expect(detectVariableColumns(["Entity ID", "V1 Legal", "V10", "Notes"])).toEqual({ V1: "V1 Legal", V10: "V10" });
    expect(parseYesNo("Yes")).toBe("yes");
    expect(parseYesNo("n")).toBe("no");
    expect(parseYesNo("")).toBe("unreviewed");
    expect(parseYesNo("maybe")).toBeNull();
  });
});

describe("imports into the database", () => {
  let ctx: Ctx;
  let S: Awaited<ReturnType<typeof realEstateSetup>>;
  beforeAll(async () => {
    const db = await testDb();
    ctx = await makeWorkspace(db);
    S = await realEstateSetup(ctx);
  });

  it("imports 2,000 prompts, preserves every row and reports invalid rows", async () => {
    const rows = Array.from({ length: 2000 }, (_, i) => ({ rowNumber: i + 2, data: { prompt: i % 500 === 0 ? "" : `Question number ${i % 1700} about plots?`, keyword: `kw${i}`, location: "Nagpur" } }));
    const t0 = Date.now();
    const r = await pr.importPrompts(ctx, S.projectId, rows, { filename: "big.csv", sheet: "", mapping: {} });
    expect(r.inserted).toBe(1996);
    expect(r.rejected).toHaveLength(4);
    expect(r.exactDuplicates).toBeGreaterThan(0);
    const all = await pr.listPrompts(ctx, S.projectId);
    expect(all).toHaveLength(1996);
    expect(new Set(all.map((p) => p.code)).size).toBe(1996);
    expect(Date.now() - t0).toBeLessThan(60000);
    // dedup is user-controlled: excluding keeps the row
    const dup = all.find((p) => p.duplicateStatus === "exact_duplicate")!;
    await pr.resolveDuplicate(ctx, S.projectId, [dup.id], "exclude");
    expect((await pr.listPrompts(ctx, S.projectId)).find((p) => p.id === dup.id)!.duplicateStatus).toBe("excluded");
  });

  it("imports a master workbook preserving original IDs and flags duplicate names", async () => {
    const ind = await libs.upsertIndustry(ctx, { name: "Education" });
    const { versionId } = await libs.createLibrary(ctx, { industryId: ind, name: "Edu" });
    const r = await libs.importMasterEntities(
      ctx,
      versionId,
      [
        { rowNumber: 2, data: { code: "ED-01", name: "Course", family: "Programs", attributes: "Duration; Fees" } },
        { rowNumber: 3, data: { code: "ED-02", name: "Course", family: "Programs" } },
        { rowNumber: 4, data: { code: "ED-01", name: "Dup id" } },
        { rowNumber: 5, data: { code: "ED-03", name: "" } },
      ],
      { filename: "edu.xlsx", sheet: "S1", mapping: {} },
    );
    expect(r.created).toBe(2);
    expect(r.rejected).toHaveLength(2);
    expect(r.duplicates).toHaveLength(1);
    const ents2 = await libs.masterEntitiesWithDetail(ctx, versionId);
    expect(ents2.map((e) => e.code)).toContain("ED-01");
    expect(ents2.map((e) => e.code)).toContain("ED-02");
    expect(ents2.find((e) => e.code === "ED-01")!.attributes).toEqual(["Duration", "Fees"]);
  });

  it("imports an exclusion list by original ID without inventing missing entities", async () => {
    const r = await ents.importExclusions(
      ctx,
      S.clientId,
      [
        { rowNumber: 2, data: { name: "Airport" } },
        { rowNumber: 3, data: { name: "Airport" } },
        { rowNumber: 4, data: { code: "E999" } },
      ],
      { filename: "excl.csv", sheet: "", mapping: {} },
    );
    expect(r.uniqueExcluded).toBe(1);
    expect(r.duplicateRows).toBe(1);
    expect(r.rejected).toHaveLength(1);
    const rec = await ents.reconcile(ctx, S.clientId);
    expect(rec.counts.excluded).toBe(1);
    expect(rec.counts.masterCount).toBe(19);
    expect(rec.discrepancies).toEqual([]);
  });

  it("imports a variable framework and optionally marks it approved only when it totals 100%", async () => {
    const c2 = await clients.createClient(ctx, { ...(await clients.listClients(ctx))[0], name: "Other RE client", industryId: S.industryId } as never);
    const bad = await wt.importVariables(ctx, c2, [{ rowNumber: 2, data: { code: "V1", name: "A", weight: "60" } }, { rowNumber: 3, data: { code: "V2", name: "B", weight: "30" } }], { filename: "v.csv", sheet: "", mapping: {}, markApproved: true });
    expect(bad.valid).toBe(false);
    expect(bad.approved).toBe(false);
    await wt.deleteDraftVersion(ctx, c2, bad.versionId);
    const good = await wt.importVariables(ctx, c2, [{ rowNumber: 2, data: { code: "V1", name: "A", weight: "0.6" } }, { rowNumber: 3, data: { code: "V2", name: "B", weight: "0.4" } }], { filename: "v.csv", sheet: "", mapping: {}, markApproved: true });
    expect(good.total).toBe(100);
    expect(good.approved).toBe(true);
  });

  it("imports an existing Yes/No weighting matrix and recalculates", async () => {
    const headers = ["Entity ID", "Entity", "V1", "V2", "V3", "V4", "V5", "V6", "V7", "V8", "V9", "V10"];
    const plot = S.byName["Plot"];
    const raw = { "Entity ID": plot.code, Entity: "Plot", V1: "No", V2: "Yes", V3: "Yes", V4: "Yes", V5: "Yes", V6: "Yes", V7: "No", V8: "No", V9: "No", V10: "Yes" };
    const r = await wt.importWeightings(ctx, S.clientId, headers, [{ rowNumber: 2, data: { code: plot.code, name: "Plot" }, raw }], { filename: "w.xlsx", sheet: "", mapping: {} });
    expect(r.imported).toBe(1);
    const m = await wt.weightingMatrix(ctx, S.clientId);
    const row = m!.rows.find((x) => x.entity.id === plot.id)!;
    expect(row.result.weightedCoverage).toBe(14 + 12 + 12 + 10 + 10 + 4);
    expect(row.result.isComplete).toBe(true);
  });

  it("context import keeps unsourced claims flagged and generic topics can support multiple contexts", async () => {
    const r = await cx.importContext(ctx, S.projectId, [{ rowNumber: 2, data: { entity: "Employment Hub", name: "MIHAN", contextType: "geography" } }], { filename: "c.csv", sheet: "", mapping: {} });
    expect(r.created).toBe(1);
    const st = await cx.contextState(ctx, S.projectId);
    expect(st.instances[0].verificationStatus).toBe("requires_verification");
    // a generic topic can carry several destination pages
    const relId = (await rel.createRelationship(ctx, S.projectId, { primaryEntityId: S.byName["Property Title"].id, supportingEntityIds: [S.byName["Ownership"].id], source: "manual" })).id;
    const t = await tp.createTopic(ctx, S.projectId, { relationshipId: relId, primaryEntityId: S.byName["Property Title"].id, supportingEntityIds: [S.byName["Ownership"].id], topicType: "generic", broadTopic: "Due diligence", mediumTopic: "Title", narrowTopic: "What documents prove land ownership?" });
    await tp.setTopicTargets(ctx, S.projectId, t.id!, [
      { url: "https://www.hoabl.com/property/nagpur", isPrimary: true },
      { url: "https://www.hoabl.com/property/goa" },
    ]);
    const topic = (await tp.listTopics(ctx, S.projectId)).find((x) => x.id === t.id)!;
    expect(topic.targets).toHaveLength(2);
    expect(topic.topicType).toBe("generic");
    // duplicate narrow topic for the same primary is skipped, not duplicated
    const again = await tp.createTopic(ctx, S.projectId, { primaryEntityId: S.byName["Property Title"].id, topicType: "generic", broadTopic: "x", mediumTopic: "y", narrowTopic: "What documents prove land ownership?" });
    expect(again.id).toBeNull();
  });
});
