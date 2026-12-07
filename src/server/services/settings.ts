import { and, desc, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import * as s from "@/db/schema";
import { audit, requireAdmin, type Ctx } from "../access";
import { envProviderConfig, providerStatus, type ProviderConfig, type ProviderName } from "@/lib/ai/providers";
import type { DBOrTx } from "@/db";

export const aiSettingsSchema = z.object({
  provider: z.enum(["env", "none", "openai", "gemini", "anthropic", "ollama", "groq"]).default("env"),
  model: z.string().trim().max(120).default(""),
  embeddingModel: z.string().trim().max(120).default(""),
  batchSize: z.coerce.number().int().min(1).max(200).default(Number(process.env.JOB_BATCH_SIZE ?? 20)),
  concurrency: z.coerce.number().int().min(1).max(8).default(Number(process.env.JOB_CONCURRENCY ?? 2)),
  maxRetries: z.coerce.number().int().min(0).max(10).default(Number(process.env.JOB_MAX_RETRIES ?? 3)),
  // 0 = no limit
  maxRecordsPerJob: z.coerce.number().int().min(0).default(Number(process.env.JOB_MAX_RECORDS ?? 0)),
  perJobTokenLimit: z.coerce.number().int().min(0).default(0),
  confirmAboveRecords: z.coerce.number().int().min(0).default(100),
  consolidationThreshold: z.coerce.number().min(0.3).max(1).default(0.6),
  embeddingThreshold: z.coerce.number().min(0.5).max(1).default(0.88),
  useEmbeddings: z.boolean().default(true),
});
export type AiSettings = z.infer<typeof aiSettingsSchema>;

export async function getAiSettings(db: DBOrTx, workspaceId: string): Promise<AiSettings> {
  const [row] = await db
    .select()
    .from(s.applicationSettings)
    .where(and(eq(s.applicationSettings.workspaceId, workspaceId), eq(s.applicationSettings.key, "ai")))
    .limit(1);
  return aiSettingsSchema.parse(row?.value ?? {});
}

export async function saveAiSettings(ctx: Ctx, value: Partial<AiSettings>) {
  requireAdmin(ctx);
  const cur = await getAiSettings(ctx.db, ctx.workspaceId);
  const next = aiSettingsSchema.parse({ ...cur, ...value });
  await ctx.db
    .insert(s.applicationSettings)
    .values({ workspaceId: ctx.workspaceId, key: "ai", value: next })
    .onConflictDoUpdate({ target: [s.applicationSettings.workspaceId, s.applicationSettings.key], set: { value: next, updatedAt: new Date() } });
  await audit(ctx, "settings.ai", "workspace", ctx.workspaceId, { provider: next.provider, model: next.model });
  return next;
}

export function resolveProviderConfig(settings: AiSettings): ProviderConfig {
  const env = envProviderConfig();
  if (settings.provider === "env") return { ...env, model: settings.model || env.model, embeddingModel: settings.embeddingModel || env.embeddingModel };
  return { provider: settings.provider as ProviderName, model: settings.model || undefined, embeddingModel: settings.embeddingModel || undefined };
}

export async function aiStatus(db: DBOrTx, workspaceId: string) {
  const settings = await getAiSettings(db, workspaceId);
  const cfg = resolveProviderConfig(settings);
  return { settings, status: providerStatus(cfg), config: cfg };
}

export async function usageSummary(ctx: Ctx, days = 30) {
  const since = new Date(Date.now() - days * 86400000);
  const rows = await ctx.db
    .select({
      provider: s.aiUsageLogs.provider,
      model: s.aiUsageLogs.model,
      requests: sql<number>`count(*)::int`,
      failed: sql<number>`sum(case when ${s.aiUsageLogs.success} then 0 else 1 end)::int`,
      cached: sql<number>`sum(case when ${s.aiUsageLogs.cached} then 1 else 0 end)::int`,
      inputTokens: sql<number>`coalesce(sum(${s.aiUsageLogs.inputTokens}),0)::int`,
      outputTokens: sql<number>`coalesce(sum(${s.aiUsageLogs.outputTokens}),0)::int`,
    })
    .from(s.aiUsageLogs)
    .where(and(eq(s.aiUsageLogs.workspaceId, ctx.workspaceId), gte(s.aiUsageLogs.createdAt, since)))
    .groupBy(s.aiUsageLogs.provider, s.aiUsageLogs.model);
  const jobs = await ctx.db
    .select({ status: s.aiGenerationJobs.status, n: sql<number>`count(*)::int` })
    .from(s.aiGenerationJobs)
    .where(eq(s.aiGenerationJobs.workspaceId, ctx.workspaceId))
    .groupBy(s.aiGenerationJobs.status);
  const recent = await ctx.db
    .select()
    .from(s.aiUsageLogs)
    .where(eq(s.aiUsageLogs.workspaceId, ctx.workspaceId))
    .orderBy(desc(s.aiUsageLogs.createdAt))
    .limit(50);
  return { byModel: rows, jobs, recent };
}
