/**
 * Batch job mechanism for AI operations.
 *  - Jobs are split into persisted batches; each batch is applied at most once (appliedAt set in the
 *    same transaction as the apply), so retries/resumes never duplicate output.
 *  - Exponential backoff on retryable provider errors; per-batch attempt limit; cancellation.
 *  - Runs in-process (default, required for embedded PGlite) or in a separate worker (`npm run worker`).
 *  - Never depends on a single long HTTP request: the API only enqueues.
 */
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { getDb, type DB } from "@/db";
import * as s from "@/db/schema";
import { OPERATIONS, batchSizeFor, buildUserPrompt, type OperationId } from "@/lib/ai/operations";
import { extractJson, generateStructured, ProviderError } from "@/lib/ai/providers";
import { sha256 } from "@/lib/hash";
import { HANDLERS, type JobInfo } from "./ai/handlers";
import { audit, loadClient, loadProject, membershipFor, requireWrite, type Ctx, type Role } from "./access";
import { badRequest, conflict, notFound } from "./errors";
import { aiStatus, getAiSettings } from "./services/settings";
import { chunk } from "./services/common";
import { loadLibraryVersion } from "./services/libraries";
import { rateLimit } from "./rate-limit";

export type JobMode = "full" | "missing_only" | "selected" | "retry_failed" | "regenerate_selected";

export interface CreateJobInput {
  operation: OperationId;
  clientId?: string | null;
  projectId?: string | null;
  mode?: JobMode;
  recordIds?: string[];
  params?: Record<string, unknown>;
  confirmed?: boolean;
}

async function authorizeScope(ctx: Ctx, input: { operation: OperationId; clientId?: string | null; projectId?: string | null; params?: Record<string, unknown> }) {
  const h = HANDLERS[input.operation];
  if (!h) throw badRequest("Unknown operation.");
  let clientId = input.clientId ?? null;
  const projectId = input.projectId ?? null;
  if (h.scope === "project") {
    if (!projectId) throw badRequest("This operation requires a project.");
    const { client } = await loadProject(ctx, projectId, true);
    clientId = client.id;
  } else if (h.scope === "client") {
    if (!clientId) throw badRequest("This operation requires a client.");
    await loadClient(ctx, clientId, true);
  } else {
    if (clientId) await loadClient(ctx, clientId, true);
    else {
      requireWrite(ctx);
      if (!input.params?.libraryVersionId) throw badRequest("libraryVersionId is required.");
      await loadLibraryVersion(ctx, String(input.params.libraryVersionId));
    }
  }
  return { clientId, projectId };
}

export async function createJob(ctx: Ctx, input: CreateJobInput) {
  await rateLimit(ctx.db, `ai-job:${ctx.userId}`, 30, 60);
  const { status, settings } = await aiStatus(ctx.db, ctx.workspaceId);
  if (!status.configured)
    throw badRequest(
      `No AI provider is configured (${status.provider}${status.missing.length ? `, missing ${status.missing.join(", ")}` : ""}). Configure one in Settings, or use "Manual AI import" to paste a structured response.`,
    );
  const { clientId, projectId } = await authorizeScope(ctx, input);
  const mode: JobMode = input.mode ?? "missing_only";
  const params: Record<string, unknown> = { ...(input.params ?? {}), recordIds: input.recordIds };
  const running = await ctx.db
    .select()
    .from(s.aiGenerationJobs)
    .where(
      and(
        eq(s.aiGenerationJobs.workspaceId, ctx.workspaceId),
        eq(s.aiGenerationJobs.operation, input.operation),
        inArray(s.aiGenerationJobs.status, ["queued", "processing"]),
        projectId ? eq(s.aiGenerationJobs.projectId, projectId) : clientId ? eq(s.aiGenerationJobs.clientId, clientId) : sql`true`,
      ),
    )
    .limit(1);
  if (running[0]) throw conflict("The same operation is already queued or running for this scope. Wait for it or cancel it.");
  const jobInfo: JobInfo = { id: "pending", workspaceId: ctx.workspaceId, clientId, projectId, operation: input.operation, mode, params };
  const records = await HANDLERS[input.operation].listRecords(ctx, jobInfo);
  if (records.length === 0) throw await nothingToProcess(ctx, input.operation, mode, { clientId, projectId });
  if (settings.maxRecordsPerJob > 0 && records.length > settings.maxRecordsPerJob) throw badRequest(`This job would process ${records.length} records; the configured maximum is ${settings.maxRecordsPerJob}. Select fewer records.`);
  if (settings.confirmAboveRecords > 0 && records.length > settings.confirmAboveRecords && !input.confirmed)
    return { needsConfirmation: true as const, records: records.length, batches: Math.ceil(records.length / batchSizeFor(OPERATIONS[input.operation], settings.batchSize)), provider: status.provider, model: status.model };
  const op = OPERATIONS[input.operation];
  const batchSize = batchSizeFor(op, settings.batchSize);
  const [job] = await ctx.db
    .insert(s.aiGenerationJobs)
    .values({
      workspaceId: ctx.workspaceId,
      clientId,
      projectId,
      operation: input.operation,
      mode,
      totalRecords: records.length,
      batchSize,
      params: jobInfo.params,
      inputVersion: op.version,
      provider: status.provider,
      model: status.model,
      createdBy: ctx.userId,
    })
    .returning();
  const batches = chunk(records, batchSize);
  for (let i = 0; i < batches.length; i++) await ctx.db.insert(s.aiJobBatches).values({ jobId: job.id, batchIndex: i, recordIds: batches[i] });
  await audit(ctx, "job.create", "ai_job", job.id, { operation: input.operation, records: records.length, mode }, { clientId, projectId });
  kickRunner();
  return { needsConfirmation: false as const, jobId: job.id, records: records.length, batches: batches.length };
}

export async function cancelJob(ctx: Ctx, jobId: string) {
  const job = await loadJob(ctx, jobId);
  if (!["queued", "processing"].includes(job.status)) throw conflict("Only queued or processing jobs can be cancelled.");
  await ctx.db.update(s.aiGenerationJobs).set({ cancelRequested: true, ...(job.status === "queued" ? { status: "cancelled", completedAt: new Date() } : {}) }).where(eq(s.aiGenerationJobs.id, jobId));
  await audit(ctx, "job.cancel", "ai_job", jobId);
}

/** Resume an incomplete job or retry its failed batches (same job id; applied batches are never reapplied). */
export async function retryJob(ctx: Ctx, jobId: string) {
  const job = await loadJob(ctx, jobId);
  if (["queued", "processing"].includes(job.status)) throw conflict("Job is still active.");
  const failed = await ctx.db
    .select()
    .from(s.aiJobBatches)
    .where(and(eq(s.aiJobBatches.jobId, jobId), inArray(s.aiJobBatches.status, ["failed", "pending", "processing"])));
  if (!failed.length) throw badRequest("No failed or unfinished batches to retry.");
  await ctx.db.update(s.aiJobBatches).set({ status: "pending", attempts: 0, error: "" }).where(inArray(s.aiJobBatches.id, failed.map((b) => b.id)));
  await ctx.db
    .update(s.aiGenerationJobs)
    .set({ status: "queued", cancelRequested: false, retryCount: job.retryCount + 1, completedAt: null, lockedBy: null, lockedAt: null })
    .where(eq(s.aiGenerationJobs.id, jobId));
  await audit(ctx, "job.retry", "ai_job", jobId, { batches: failed.length });
  kickRunner();
}

async function loadJob(ctx: Ctx, jobId: string) {
  const [job] = await ctx.db.select().from(s.aiGenerationJobs).where(eq(s.aiGenerationJobs.id, jobId)).limit(1);
  if (!job || job.workspaceId !== ctx.workspaceId) throw notFound("Job");
  if (job.projectId) await loadProject(ctx, job.projectId);
  else if (job.clientId) await loadClient(ctx, job.clientId);
  return job;
}

export async function getJob(ctx: Ctx, jobId: string) {
  const job = await loadJob(ctx, jobId);
  const batches = await ctx.db.select().from(s.aiJobBatches).where(eq(s.aiJobBatches.jobId, jobId)).orderBy(asc(s.aiJobBatches.batchIndex));
  return { job, batches: batches.map((b) => ({ index: b.batchIndex, status: b.status, attempts: b.attempts, error: b.error, records: b.recordIds.length })) };
}

export async function listJobs(ctx: Ctx, filter: { projectId?: string; clientId?: string; limit?: number } = {}) {
  const conds = [eq(s.aiGenerationJobs.workspaceId, ctx.workspaceId)];
  if (filter.projectId) conds.push(eq(s.aiGenerationJobs.projectId, filter.projectId));
  if (filter.clientId) conds.push(eq(s.aiGenerationJobs.clientId, filter.clientId));
  return ctx.db
    .select()
    .from(s.aiGenerationJobs)
    .where(and(...conds))
    .orderBy(desc(s.aiGenerationJobs.createdAt))
    .limit(filter.limit ?? 50);
}

/* --------------------------- manual structured import --------------------------- */

/**
 * Plain-language "nothing to do" error. details.reason lets the UI show a calm notice with
 * one-click choices instead of an error; details.waiting explains items that are not used yet.
 */
async function nothingToProcess(ctx: Ctx, operation: string, mode: JobMode, scope: { clientId: string | null; projectId: string | null }) {
  const waiting = await waitingHint(ctx, operation, scope).catch(() => null);
  return mode === "missing_only"
    ? badRequest(`Everything here already has an AI result.${waiting ? ` ${waiting}` : ""}`, { reason: "nothing_to_process", waiting })
    : badRequest(waiting ?? "There is nothing to process here yet. Add or approve the items this step needs first.", { reason: "nothing_to_process", waiting });
}

/** Items that exist but are not used by an AI step until they are approved. */
async function waitingHint(ctx: Ctx, operation: string, { clientId, projectId }: { clientId: string | null; projectId: string | null }): Promise<string | null> {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  if (operation === "topic_generation" && projectId) {
    const [r] = await ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.entityRelationships)
      .where(and(eq(s.entityRelationships.projectId, projectId), eq(s.entityRelationships.reviewStatus, "pending")));
    if (r?.n) return `${plural(r.n, "relationship is", "relationships are")} still waiting for approval on the Relationships page. Only approved relationships become topics - approve them, then run this again.`;
  }
  const usesEntities = ["relationship_generation", "variable_mapping", "attribute_generation", "context_applicability"];
  if (usesEntities.includes(operation) && clientId) {
    const [r] = await ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(s.clientEntities)
      .where(and(eq(s.clientEntities.clientId, clientId), eq(s.clientEntities.status, "pending")));
    if (r?.n) return `${plural(r.n, "entity is", "entities are")} still waiting for approval on the Entities page. Only approved entities are used here - approve them, then run this again.`;
  }
  return null;
}

export async function manualPrompt(ctx: Ctx, input: CreateJobInput & { skipRecordIds?: string[] }) {
  const { clientId, projectId } = await authorizeScope(ctx, input);
  const mode: JobMode = input.mode ?? "missing_only";
  const params = { ...(input.params ?? {}), recordIds: input.recordIds };
  const info: JobInfo = { id: "manual", workspaceId: ctx.workspaceId, clientId, projectId, operation: input.operation, mode, params };
  const h = HANDLERS[input.operation];
  const settings = await getAiSettings(ctx.db, ctx.workspaceId);
  const listed = await h.listRecords(ctx, info);
  if (!listed.length) throw await nothingToProcess(ctx, input.operation, mode, { clientId, projectId });
  // batches already pasted in this dialog are skipped, so "Next batch" moves on even in "redo all" mode
  const skip = new Set(input.skipRecordIds ?? []);
  const all = listed.filter((r) => !skip.has(r));
  if (!all.length) throw badRequest("All batches are done.");
  const op = OPERATIONS[input.operation];
  const recordIds = all.slice(0, batchSizeFor(op, settings.batchSize));
  const built = await h.buildInput(ctx, info, recordIds);
  return {
    operation: op.id,
    title: op.title,
    version: op.version,
    system: op.system,
    user: buildUserPrompt(op, built.sections, built.extra),
    recordIds,
    params: info.params,
    remaining: all.length - recordIds.length,
  };
}

export async function manualApply(ctx: Ctx, input: CreateJobInput & { responseText: string; recordIds: string[]; params?: Record<string, unknown> }) {
  const { clientId, projectId } = await authorizeScope(ctx, input);
  const op = OPERATIONS[input.operation];
  const parsed = extractJson(input.responseText);
  if (!parsed) throw badRequest("The pasted response does not contain a valid JSON object.");
  const v = op.schema.safeParse(parsed);
  if (!v.success) throw badRequest(`Pasted JSON does not match the ${op.title} schema: ${v.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  const info: JobInfo = { id: "manual", workspaceId: ctx.workspaceId, clientId, projectId, operation: input.operation, mode: input.mode ?? "selected", params: input.params ?? {} };
  const h = HANDLERS[input.operation];
  const res = await ctx.db.transaction(async (tx) => h.apply({ ...ctx, db: tx }, info, v.data, input.recordIds, { source: "manual_ai_import" }));
  const [job] = await ctx.db
    .insert(s.aiGenerationJobs)
    .values({
      workspaceId: ctx.workspaceId,
      clientId,
      projectId,
      operation: input.operation,
      mode: "manual_import",
      status: res.failed && !res.ok ? "failed" : res.failed ? "partially_completed" : "completed",
      totalRecords: input.recordIds.length,
      processedRecords: input.recordIds.length,
      successfulRecords: res.ok,
      failedRecords: res.failed,
      provider: "manual_import",
      model: "",
      inputVersion: op.version,
      params: info.params,
      errorLog: res.messages.map((m) => ({ at: new Date().toISOString(), message: m })),
      createdBy: ctx.userId,
      startedAt: new Date(),
      completedAt: new Date(),
    })
    .returning();
  await audit(ctx, "job.manual_import", "ai_job", job.id, { operation: input.operation, ok: res.ok, failed: res.failed }, { clientId, projectId });
  return { jobId: job.id, ...res };
}

/* ------------------------------------ runner ------------------------------------ */

const WORKER_ID = `${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
const STALE_MS = 5 * 60 * 1000;
/** Extra "provider says slow down" waits a batch may take before a 429 counts as a normal failed attempt. */
const MAX_RATE_LIMIT_WAITS = 6;
const g = globalThis as unknown as { __pentityRunner?: { timer?: NodeJS.Timeout; busy: boolean; started: boolean } };
const runner = (g.__pentityRunner ??= { busy: false, started: false });

/**
 * How queued AI jobs get run:
 *  - inprocess  : a timer inside the long-running Next.js server (local / single machine; default)
 *  - external   : a separate `npm run worker` process
 *  - serverless : no background process (Vercel). The API route runs jobs after its response, in
 *                 time-boxed chunks; the AI panel's status polling keeps the next chunk going.
 */
export function runnerMode(): "inprocess" | "external" | "serverless" {
  const m = process.env.JOB_RUNNER || (process.env.VERCEL ? "serverless" : "inprocess");
  return m === "external" || m === "serverless" ? m : "inprocess";
}

export function ensureRunner() {
  if (runner.started) return;
  if (runnerMode() !== "inprocess") return;
  runner.started = true;
  runner.timer = setInterval(() => void tick(), 3000);
  runner.timer.unref?.();
}

export function kickRunner() {
  if (runnerMode() !== "inprocess") return;
  ensureRunner();
  setTimeout(() => void tick(), 50);
}

/** Seconds a serverless invocation may spend starting new batches (keep below the route's maxDuration). */
const serverlessBudgetMs = () => Number(process.env.JOB_TIME_BUDGET_S ?? 200) * 1000;

/** Serverless mode: work through queued jobs until the time budget is used up. */
export async function drainJobs(budgetMs = serverlessBudgetMs()): Promise<void> {
  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    if (!(await tick(deadline))) return;
  }
}

export async function tick(deadline?: number): Promise<boolean> {
  if (runner.busy) return false;
  runner.busy = true;
  try {
    const db = await getDb();
    const job = await claimJob(db);
    if (!job) return false;
    await processJob(db, job.id, deadline);
    return true;
  } catch (e) {
    console.error("[jobs] tick error", e);
    return false;
  } finally {
    runner.busy = false;
  }
}

async function claimJob(db: DB) {
  const stale = new Date(Date.now() - STALE_MS);
  const candidates = await db
    .select()
    .from(s.aiGenerationJobs)
    .where(
      or(
        eq(s.aiGenerationJobs.status, "queued"),
        and(eq(s.aiGenerationJobs.status, "processing"), or(isNull(s.aiGenerationJobs.lockedAt), lt(s.aiGenerationJobs.lockedAt, stale))),
      ),
    )
    .orderBy(asc(s.aiGenerationJobs.createdAt))
    .limit(5);
  for (const c of candidates) {
    const res = await db
      .update(s.aiGenerationJobs)
      .set({ status: "processing", lockedBy: WORKER_ID, lockedAt: new Date(), startedAt: c.startedAt ?? new Date() })
      .where(and(eq(s.aiGenerationJobs.id, c.id), or(isNull(s.aiGenerationJobs.lockedAt), lt(s.aiGenerationJobs.lockedAt, stale), eq(s.aiGenerationJobs.status, "queued"))))
      .returning();
    if (res[0]) return res[0];
  }
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `deadline` (ms timestamp): stop starting new batches after it and put the job back in the queue. */
export async function processJob(db: DB, jobId: string, deadline?: number) {
  const [job] = await db.select().from(s.aiGenerationJobs).where(eq(s.aiGenerationJobs.id, jobId));
  if (!job) return;
  const m = job.createdBy ? await membershipFor(db, job.createdBy, job.workspaceId) : null;
  const ctx: Ctx = { db, userId: job.createdBy ?? "system", workspaceId: job.workspaceId, role: (m?.role as Role) ?? "editor" };
  const { settings, config } = await aiStatus(db, job.workspaceId);
  const op = OPERATIONS[job.operation as OperationId];
  const h = HANDLERS[job.operation as OperationId];
  const info: JobInfo = { id: job.id, workspaceId: job.workspaceId, clientId: job.clientId, projectId: job.projectId, operation: job.operation, mode: job.mode, params: job.params };
  const errorLog = [...job.errorLog];
  let tokensUsed = 0;
  const pending = await db
    .select()
    .from(s.aiJobBatches)
    .where(and(eq(s.aiJobBatches.jobId, jobId), inArray(s.aiJobBatches.status, ["pending", "failed", "processing"]), isNull(s.aiJobBatches.appliedAt)))
    .orderBy(asc(s.aiJobBatches.batchIndex));
  const queue = pending.filter((b) => b.attempts <= settings.maxRetries);
  let stopReason = "";
  let pauseUntil = 0; // shared across workers: set when the provider says "slow down"

  const runBatch =async (b: (typeof pending)[number]) => {
    const [fresh] = await db.select({ c: s.aiGenerationJobs.cancelRequested }).from(s.aiGenerationJobs).where(eq(s.aiGenerationJobs.id, jobId));
    if (fresh?.c) {
      stopReason = "cancelled";
      return;
    }
    if (settings.perJobTokenLimit > 0 && tokensUsed >= settings.perJobTokenLimit) {
      stopReason = `Per-job token limit (${settings.perJobTokenLimit}) reached`;
      return;
    }
    await db.update(s.aiJobBatches).set({ status: "processing", updatedAt: new Date() }).where(eq(s.aiJobBatches.id, b.id));
    await db.update(s.aiGenerationJobs).set({ lockedAt: new Date() }).where(eq(s.aiGenerationJobs.id, jobId));
    let attempt = b.attempts;
    let rateLimitWaits = 0;
    while (attempt <= settings.maxRetries) {
      attempt++;
      if (pauseUntil > Date.now()) await sleep(pauseUntil - Date.now()); // another worker hit the rate limit
      try {
        const built = await h.buildInput(ctx, info, b.recordIds);
        const user = buildUserPrompt(op, built.sections, built.extra);
        const hash = sha256(`${op.id}|${op.version}|${config.provider}|${config.model ?? ""}|${op.system}|${user}`);
        let output: unknown;
        let grounding: Array<{ url: string; title: string }> | undefined;
        const [cached] = built.grounding ? [] : await db.select().from(s.aiResponseCache).where(eq(s.aiResponseCache.inputHash, hash)).limit(1);
        const t0 = Date.now();
        if (cached) {
          output = cached.output;
          await db.insert(s.aiUsageLogs).values({ workspaceId: job.workspaceId, jobId, operation: op.id, provider: cached.provider, model: cached.model, success: true, cached: true });
        } else {
          try {
            const r = await generateStructured(config, { system: op.system, user, maxOutputTokens: built.maxOutputTokens, grounding: built.grounding });
            tokensUsed += (r.inputTokens ?? 0) + (r.outputTokens ?? 0);
            await db.insert(s.aiUsageLogs).values({
              workspaceId: job.workspaceId,
              jobId,
              operation: op.id,
              provider: config.provider,
              model: r.model,
              inputTokens: r.inputTokens,
              outputTokens: r.outputTokens,
              success: true,
              durationMs: Date.now() - t0,
            });
            output = extractJson(r.text);
            grounding = r.groundingSources;
            if (!output) throw new ProviderError("Model reply contained no parseable JSON.", true);
            const valid = op.schema.safeParse(output);
            if (!valid.success) throw new ProviderError(`Output failed schema validation: ${valid.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`, true);
            output = valid.data;
            if (!built.grounding)
              await db
                .insert(s.aiResponseCache)
                .values({ inputHash: hash, operation: op.id, promptVersion: op.version, output, provider: config.provider, model: r.model })
                .onConflictDoNothing();
          } catch (e) {
            await db.insert(s.aiUsageLogs).values({
              workspaceId: job.workspaceId,
              jobId,
              operation: op.id,
              provider: config.provider,
              model: config.model ?? "",
              success: false,
              error: (e as Error).message.slice(0, 500),
              durationMs: Date.now() - t0,
            });
            throw e;
          }
        }
        // apply exactly once (idempotency): appliedAt guard inside the same transaction
        const res = await db.transaction(async (tx) => {
          const [cur] = await tx.select().from(s.aiJobBatches).where(eq(s.aiJobBatches.id, b.id));
          if (cur.appliedAt) return null;
          const r = await h.apply({ ...ctx, db: tx }, info, output, b.recordIds, { source: "ai", groundingSources: grounding });
          await tx.update(s.aiJobBatches).set({ status: "completed", appliedAt: new Date(), attempts: attempt, error: "", inputHash: hash, updatedAt: new Date() }).where(eq(s.aiJobBatches.id, b.id));
          return r;
        });
        if (res) {
          if (res.messages.length) errorLog.push(...res.messages.slice(0, 20).map((m) => ({ at: new Date().toISOString(), batch: b.batchIndex, message: m })));
          await db
            .update(s.aiGenerationJobs)
            .set({
              processedRecords: sql`${s.aiGenerationJobs.processedRecords} + ${b.recordIds.length}`,
              successfulRecords: sql`${s.aiGenerationJobs.successfulRecords} + ${Math.min(res.ok, b.recordIds.length)}`,
              failedRecords: sql`${s.aiGenerationJobs.failedRecords} + ${Math.min(res.failed, b.recordIds.length)}`,
              errorLog,
            })
            .where(eq(s.aiGenerationJobs.id, jobId));
        }
        return;
      } catch (e) {
        const err = e as Error;
        const retryable = err instanceof ProviderError ? err.retryable : false;
        const msg = err.message.slice(0, 1000);
        errorLog.push({ at: new Date().toISOString(), batch: b.batchIndex, message: `Attempt ${attempt}: ${msg}` });
        await db.update(s.aiJobBatches).set({ attempts: attempt, error: msg, updatedAt: new Date() }).where(eq(s.aiJobBatches.id, b.id));
        const status = err instanceof ProviderError ? err.status : undefined;
        // Request too large for the provider (e.g. Groq free tier: 8,000 tokens per request): split the
        // batch in half and try again, so any amount of data can be processed. Does not use up a retry.
        const tooLarge = status === 413 || (err instanceof ProviderError && /request too large|context length|maximum context|too many tokens/i.test(msg));
        if (tooLarge && b.recordIds.length > 1) {
          attempt--;
          const half = Math.ceil(b.recordIds.length / 2);
          const rest = b.recordIds.slice(half);
          b.recordIds = b.recordIds.slice(0, half);
          const [mx] = await db.select({ n: sql<number>`max(${s.aiJobBatches.batchIndex})::int` }).from(s.aiJobBatches).where(eq(s.aiJobBatches.jobId, jobId));
          const [nb] = await db.insert(s.aiJobBatches).values({ jobId, batchIndex: (mx?.n ?? 0) + 1, recordIds: rest }).returning();
          await db.update(s.aiJobBatches).set({ recordIds: b.recordIds, attempts: attempt, error: "" }).where(eq(s.aiJobBatches.id, b.id));
          queue.push(nb);
          errorLog.push({ at: new Date().toISOString(), batch: b.batchIndex, message: `Too much for one AI call - split into ${b.recordIds.length} + ${rest.length} records.` });
          continue;
        }
        // Rate limits are not real failures: wait as long as the provider asks, without using up a retry
        // (up to MAX_RATE_LIMIT_WAITS times per batch), and pause the other workers too.
        if (status === 429 && retryable && rateLimitWaits < MAX_RATE_LIMIT_WAITS) {
          rateLimitWaits++;
          attempt--;
          const hinted = err instanceof ProviderError ? err.retryAfterMs : undefined;
          const wait = Math.min(90000, hinted != null ? hinted + 1000 : 4000 * 2 ** (rateLimitWaits - 1));
          pauseUntil = Math.max(pauseUntil, Date.now() + wait);
          await sleep(pauseUntil - Date.now() + Math.random() * 500);
          await db.update(s.aiGenerationJobs).set({ lockedAt: new Date() }).where(eq(s.aiGenerationJobs.id, jobId)); // still alive
          continue;
        }
        if (!retryable || attempt > settings.maxRetries) {
          await db.update(s.aiJobBatches).set({ status: "failed" }).where(eq(s.aiJobBatches.id, b.id));
          await db
            .update(s.aiGenerationJobs)
            .set({ processedRecords: sql`${s.aiGenerationJobs.processedRecords} + ${b.recordIds.length}`, failedRecords: sql`${s.aiGenerationJobs.failedRecords} + ${b.recordIds.length}`, errorLog })
            .where(eq(s.aiGenerationJobs.id, jobId));
          if (err instanceof ProviderError && !err.retryable && err.status !== 400 && !tooLarge) stopReason = msg; // config/auth problems: stop the job
          return;
        }
        await sleep(Math.min(60000, 1500 * 2 ** (attempt - 1)) + Math.random() * 500);
      }
    }
  };

  // simple concurrency pool
  let idx = 0;
  const workers = Array.from({ length: Math.min(settings.concurrency, queue.length || 1) }, async () => {
    while (idx < queue.length && !stopReason && !(deadline && Date.now() >= deadline)) {
      const b = queue[idx++];
      await runBatch(b);
    }
  });
  await Promise.all(workers);

  // Out of time with batches left (serverless): hand the job back to the queue; the next run continues it.
  if (!stopReason && idx < queue.length) {
    await db.update(s.aiGenerationJobs).set({ status: "queued", lockedBy: null, lockedAt: null, errorLog }).where(eq(s.aiGenerationJobs.id, jobId));
    return;
  }

  const batches = await db.select().from(s.aiJobBatches).where(eq(s.aiJobBatches.jobId, jobId));
  const done = batches.filter((b) => b.status === "completed").length;
  const failed = batches.filter((b) => b.status === "failed").length;
  let status: string;
  if (stopReason === "cancelled") status = "cancelled";
  else if (done === batches.length) status = "completed";
  else if (done === 0 && (failed > 0 || stopReason)) status = "failed";
  else status = "partially_completed";
  if (stopReason && stopReason !== "cancelled") errorLog.push({ at: new Date().toISOString(), message: `Job stopped: ${stopReason}` });
  await db.update(s.aiGenerationJobs).set({ status, completedAt: new Date(), lockedBy: null, lockedAt: null, errorLog }).where(eq(s.aiGenerationJobs.id, jobId));
}
