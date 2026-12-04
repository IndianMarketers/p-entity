/**
 * Batch job runner with a mocked OpenAI-compatible provider: batching, retry on 429,
 * schema validation, idempotent re-processing, cache reuse and ID validation.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { eq } from "drizzle-orm";
import { testDb, makeWorkspace, realEstateSetup } from "./helpers";
import type { Ctx } from "@/server/access";
import * as jobs from "@/server/jobs";
import * as pr from "@/server/services/prompts";
import * as en from "@/server/services/entities";
import * as wt from "@/server/services/weighting";
import * as s from "@/db/schema";
import { saveAiSettings } from "@/server/services/settings";
import { parseRetryAfter } from "@/lib/ai/providers";

let ctx: Ctx;
let S: Awaited<ReturnType<typeof realEstateSetup>>;
let calls = 0;
let fail429 = 1;

function mockFetch() {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls++;
    if (!String(url).startsWith("http://mock-ai")) throw new Error("unexpected network call " + url);
    if (fail429 > 0) {
      fail429--;
      return new Response(JSON.stringify({ error: { message: "rate limited" } }), { status: 429 });
    }
    const body = JSON.parse(String(init.body));
    const user: string = body.messages[1].content;
    const ents = JSON.parse(user.match(/<data name="entities">\n([\s\S]*?)\n<\/data>/)![1]);
    const vars = JSON.parse(user.match(/<data name="decision_variables">\n([\s\S]*?)\n<\/data>/)![1]);
    const results = ents.map((e: { id: string }, i: number) => ({ entity_id: e.id, mappings: vars.map((v: { id: string }, j: number) => ({ variable_id: v.id, applicable: (i + j) % 3 === 0, reason: "mock" })) }));
    // one hallucinated id to verify rejection
    results.push({ entity_id: "E999", mappings: [] });
    return new Response(JSON.stringify({ model: "mock-model", choices: [{ message: { content: "```json\n" + JSON.stringify({ results }) + "\n```" } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }), { status: 200 });
  });
}

describe("AI batch job runner", () => {
  beforeAll(async () => {
    process.env.AI_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "test-key";
    process.env.OPENAI_BASE_URL = "http://mock-ai/v1";
    process.env.JOB_RUNNER = "external"; // drive processJob manually
    const db = await testDb();
    ctx = await makeWorkspace(db);
    S = await realEstateSetup(ctx);
    await saveAiSettings(ctx, { batchSize: 5, concurrency: 2, maxRetries: 3, confirmAboveRecords: 0 });
    mockFetch();
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    delete process.env.AI_PROVIDER;
    delete process.env.OPENAI_API_KEY;
  });

  it("splits into batches, retries 429 with backoff, validates IDs and applies results", async () => {
    const r = await jobs.createJob(ctx, { operation: "variable_mapping", clientId: S.clientId, mode: "missing_only" });
    expect(r.needsConfirmation).toBe(false);
    if (r.needsConfirmation) return;
    expect(r.batches).toBe(Math.ceil(19 / 5));
    await jobs.processJob(ctx.db as never, r.jobId);
    const { job, batches } = await jobs.getJob(ctx, r.jobId);
    expect(job.status).toBe("completed");
    expect(batches.every((b) => b.status === "completed")).toBe(true);
    expect(job.successfulRecords).toBe(19);
    expect(job.errorLog.some((e) => /429/.test(e.message))).toBe(true);
    expect(job.errorLog.some((e) => /E999/.test(e.message))).toBe(true);
    const m = await wt.weightingMatrix(ctx, S.clientId);
    expect(m!.rows.every((row) => row.result.isComplete)).toBe(true);
    expect(m!.rows.every((row) => Object.values(row.mappings).every((x) => !x.userReviewed && x.source === "ai"))).toBe(true);
    const usage = await ctx.db.select().from(s.aiUsageLogs).where(eq(s.aiUsageLogs.jobId, r.jobId));
    expect(usage.some((u) => !u.success)).toBe(true);
    expect(usage.filter((u) => u.success).reduce((a, u) => a + (u.inputTokens ?? 0), 0)).toBe(400);
  }, 60000);

  it("reads the provider's requested wait from rate-limit replies", () => {
    expect(parseRetryAfter(null, "Rate limit reached ... Please try again in 16.83s. Need more tokens?")).toBe(16830);
    expect(parseRetryAfter(null, "Please try again in 1m2.5s")).toBe(62500);
    expect(parseRetryAfter(null, "try again in 450ms")).toBe(450);
    expect(parseRetryAfter("7", "")).toBe(7000);
    expect(parseRetryAfter(null, "rate limited")).toBeUndefined();
  });

  it("re-processing a completed job never re-applies batches (idempotency)", async () => {
    const [job] = await ctx.db.select().from(s.aiGenerationJobs).limit(1);
    const before = calls;
    await jobs.processJob(ctx.db as never, job.id);
    expect(calls).toBe(before);
  });

  it("prevents duplicate concurrent jobs and reports nothing to do when outputs exist", async () => {
    await expect(jobs.createJob(ctx, { operation: "variable_mapping", clientId: S.clientId, mode: "missing_only" })).rejects.toThrow(/already has an AI result/);
  });

  it("says which items are still waiting for approval when there is nothing new to send", async () => {
    await en.addClientEntity(ctx, S.clientId, { name: "Stamp Duty", familyName: "Costs" }, "pending");
    const err = await jobs.createJob(ctx, { operation: "variable_mapping", clientId: S.clientId, mode: "missing_only" }).catch((e) => e);
    expect(err.message).toMatch(/already has an AI result\. 1 entity is still waiting for approval/);
    expect(err.details).toMatchObject({ reason: "nothing_to_process" });
  });

  it("regeneration reuses cached responses for identical inputs", async () => {
    const before = calls;
    const r = await jobs.createJob(ctx, { operation: "variable_mapping", clientId: S.clientId, mode: "full" });
    if (r.needsConfirmation) throw new Error("unexpected");
    await jobs.processJob(ctx.db as never, r.jobId);
    expect(calls).toBe(before); // served from ai_response_cache
    const usage = await ctx.db.select().from(s.aiUsageLogs).where(eq(s.aiUsageLogs.jobId, r.jobId));
    expect(usage.every((u) => u.cached)).toBe(true);
  });

  it("serverless time budget: an out-of-time run hands the job back to the queue, the next run finishes it", async () => {
    const r = await jobs.createJob(ctx, { operation: "variable_mapping", clientId: S.clientId, mode: "full" });
    if (r.needsConfirmation) throw new Error("unexpected");
    await jobs.processJob(ctx.db as never, r.jobId, Date.now() - 1); // already out of time
    let { job } = await jobs.getJob(ctx, r.jobId);
    expect(job.status).toBe("queued");
    expect(job.lockedAt).toBeNull();
    await jobs.processJob(ctx.db as never, r.jobId);
    ({ job } = await jobs.getJob(ctx, r.jobId));
    expect(job.status).toBe("completed");
  });

  it("cancellation stops a queued job", async () => {
    await pr.importPrompts(ctx, S.projectId, [{ rowNumber: 2, data: { prompt: "What is FSI?" } }], { filename: "p", sheet: "", mapping: {} });
    const r = await jobs.createJob(ctx, { operation: "prompt_mapping", projectId: S.projectId });
    if (r.needsConfirmation) throw new Error("unexpected");
    await jobs.cancelJob(ctx, r.jobId);
    const { job } = await jobs.getJob(ctx, r.jobId);
    expect(job.status).toBe("cancelled");
  });
});
