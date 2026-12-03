import { describe, it, expect, beforeAll } from "vitest";
import { calculateEntityWeight, validateFrameworkWeights, normaliseWeights, assignPriorityBand, topicEntityCount } from "@/lib/calc/weighting";
import { testDb, makeWorkspace, realEstateSetup } from "./helpers";
import * as wt from "@/server/services/weighting";
import * as pr from "@/server/services/prompts";
import { variablesFor } from "@/server/services/common";
import type { Ctx } from "@/server/access";

const HOABL = [
  ["V1", 16],
  ["V2", 14],
  ["V3", 12],
  ["V4", 12],
  ["V5", 10],
  ["V6", 10],
  ["V7", 10],
  ["V8", 7],
  ["V9", 5],
  ["V10", 4],
] as const;
const vars = HOABL.map(([code, weight]) => ({ id: code, code, weight }));
const map = (yes: string[], rest: "no" | "unreviewed" = "no") => Object.fromEntries(vars.map((v) => [v.id, yes.includes(v.code) ? "yes" : rest])) as Record<string, "yes" | "no" | "unreviewed">;

describe("deterministic weighting engine", () => {
  it("requires weights to total exactly 100%", () => {
    expect(validateFrameworkWeights(vars).ok).toBe(true);
    const bad = validateFrameworkWeights([...vars.slice(0, 9).map((v) => ({ code: v.code, weight: v.weight })), { code: "V10", weight: 5 }]);
    expect(bad.ok).toBe(false);
    expect(bad.total).toBe(101);
    expect(validateFrameworkWeights([{ code: "V1", weight: 33.33 }, { code: "V2", weight: 33.33 }, { code: "V3", weight: 33.34 }]).ok).toBe(true);
  });

  it("Property Title example: 4 of 10 variables -> 40% coverage, 16+12+10+5 = 43% weighted", () => {
    const r = calculateEntityWeight(vars, map(["V1", "V4", "V6", "V9"]));
    expect(r.variableCount).toBe(4);
    expect(r.variableCoverage).toBe(40);
    expect(r.weightedCoverage).toBe(43);
    expect(r.isComplete).toBe(true);
  });

  it("Road Width example: 5 variables -> 50% coverage, 52% weighted", () => {
    const r = calculateEntityWeight(vars, map(["V2", "V3", "V4", "V5", "V10"]));
    expect(r.variableCount).toBe(5);
    expect(r.variableCoverage).toBe(50);
    expect(r.weightedCoverage).toBe(52);
  });

  it("does not normalise or divide by applicable weights", () => {
    const r = calculateEntityWeight(vars, map(["V10"]));
    expect(r.weightedCoverage).toBe(4); // not 100
  });

  it("distinguishes unreviewed from No", () => {
    const r = calculateEntityWeight(vars, map(["V1"], "unreviewed"));
    expect(r.isComplete).toBe(false);
    expect(r.unreviewedCount).toBe(9);
    expect(r.reviewedCount).toBe(1);
    const r2 = calculateEntityWeight(vars, map(["V1"], "no"));
    expect(r2.isComplete).toBe(true);
    expect(r2.weightedCoverage).toBe(r.weightedCoverage);
  });

  it("normalisation only when explicitly called, totals exactly 100", () => {
    const out = normaliseWeights([{ weight: 1 }, { weight: 1 }, { weight: 1 }]);
    expect(out.reduce((a, b) => a + b.weight, 0)).toBeCloseTo(100, 10);
  });

  it("priority bands never apply to incomplete mappings", () => {
    const bands = [
      { label: "Primary", minPct: 50 },
      { label: "Supporting", minPct: 0 },
    ];
    expect(assignPriorityBand(52, bands, true)).toBe("Primary");
    expect(assignPriorityBand(52, bands, false)).toMatch(/incomplete/);
  });

  it("topic entity count uses unique IDs", () => {
    expect(topicEntityCount("a", ["b", "b", "a", "c"])).toBe(3);
  });
});

describe("weighting service", () => {
  let ctx: Ctx;
  let setup: Awaited<ReturnType<typeof realEstateSetup>>;
  beforeAll(async () => {
    const db = await testDb();
    ctx = await makeWorkspace(db);
    setup = await realEstateSetup(ctx);
  });

  it("recalculates immediately when a variable selection changes", async () => {
    const v = await variablesFor(ctx.db, setup.fwVersion);
    const title = setup.byName["Property Title"];
    const changes = v.map((x) => ({ entityId: title.id, variableId: x.id, value: (["V1", "V4", "V6", "V9"].includes(x.code) ? "yes" : "no") as "yes" | "no" }));
    await wt.setMappings(ctx, setup.clientId, setup.fwVersion, changes);
    let m = await wt.weightingMatrix(ctx, setup.clientId);
    let row = m!.rows.find((r) => r.entity.id === title.id)!;
    expect(row.result.weightedCoverage).toBe(43);
    expect(row.result.variableCoverage).toBe(40);
    await wt.setMappings(ctx, setup.clientId, setup.fwVersion, [{ entityId: title.id, variableId: v.find((x) => x.code === "V9")!.id, value: "no" }]);
    m = await wt.weightingMatrix(ctx, setup.clientId);
    row = m!.rows.find((r) => r.entity.id === title.id)!;
    expect(row.result.weightedCoverage).toBe(38);
  });

  it("keeps historical scores with their framework version after a new version is approved", async () => {
    const title = setup.byName["Property Title"];
    const draft = await wt.createDraftVersion(ctx, setup.clientId, { fromVersionId: setup.fwVersion });
    const dv = await variablesFor(ctx.db, draft);
    await wt.upsertVariable(ctx, setup.clientId, draft, { id: dv[0].id, code: "V1", name: dv[0].name, weight: 20 });
    await expect(wt.approveVersion(ctx, setup.clientId, draft)).rejects.toThrow(/100%/);
    await wt.upsertVariable(ctx, setup.clientId, draft, { id: dv[1].id, code: "V2", name: dv[1].name, weight: 10 });
    await wt.approveVersion(ctx, setup.clientId, draft);
    const old = await wt.weightingMatrix(ctx, setup.clientId, setup.fwVersion);
    expect(old!.version.status).toBe("superseded");
    expect(old!.rows.find((r) => r.entity.id === title.id)!.result.weightedCoverage).toBe(38);
    const fresh = await wt.weightingMatrix(ctx, setup.clientId, draft);
    expect(fresh!.rows.find((r) => r.entity.id === title.id)!.result.isComplete).toBe(false);
    await expect(wt.setMappings(ctx, setup.clientId, setup.fwVersion, [])).rejects.toThrow(/superseded/);
  });

  it("prompt frequency never changes entity weighting", async () => {
    const before = (await wt.weightingMatrix(ctx, setup.clientId, setup.fwVersion))!.rows.find((r) => r.entity.name === "Property Title")!.result;
    const rows = Array.from({ length: 50 }, (_, i) => ({ rowNumber: i + 2, data: { prompt: `How do I verify property title ${i}?` } }));
    await pr.importPrompts(ctx, setup.projectId, rows, { filename: "x.csv", sheet: "", mapping: {} });
    const ps = await pr.listPrompts(ctx, setup.projectId);
    for (const p of ps.slice(0, 50)) await pr.setPromptEntities(ctx, setup.projectId, p.id, [setup.byName["Property Title"].id]);
    const after = (await wt.weightingMatrix(ctx, setup.clientId, setup.fwVersion))!.rows.find((r) => r.entity.name === "Property Title")!.result;
    expect(after).toEqual(before);
  });
});
