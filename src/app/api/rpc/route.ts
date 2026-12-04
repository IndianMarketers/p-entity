import { NextResponse, after } from "next/server";
import { withCtx } from "@/server/http";
import { runAction } from "@/server/rpc";
import { rateLimit } from "@/server/rate-limit";
import { drainJobs, runnerMode } from "@/server/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Serverless (Vercel): queued AI work runs after the response, inside this function's time limit.
export const maxDuration = 300;

export const POST = withCtx(async (ctx, req) => {
  const body = (await req.json().catch(() => null)) as { action?: string; input?: unknown } | null;
  if (!body?.action) return NextResponse.json({ error: "Missing action" }, { status: 400 });
  if (body.action.startsWith("ai.") || body.action === "jobs.create" || body.action === "settings.testAi" || body.action === "consolidation.compute")
    await rateLimit(ctx.db, `ai:${ctx.userId}`, 60, 60);
  const result = await runAction(ctx, body.action, body.input);
  // Starting, retrying or checking on a job keeps queued work moving when there is no background worker.
  if (body.action.startsWith("jobs.") && runnerMode() === "serverless") after(() => drainJobs());
  return NextResponse.json({ ok: true, result: result ?? null });
});
