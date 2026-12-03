import { NextResponse } from "next/server";
import { withCtx } from "@/server/http";
import { runAction } from "@/server/rpc";
import { rateLimit } from "@/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withCtx(async (ctx, req) => {
  const body = (await req.json().catch(() => null)) as { action?: string; input?: unknown } | null;
  if (!body?.action) return NextResponse.json({ error: "Missing action" }, { status: 400 });
  if (body.action.startsWith("ai.") || body.action === "jobs.create" || body.action === "settings.testAi" || body.action === "consolidation.compute")
    await rateLimit(ctx.db, `ai:${ctx.userId}`, 60, 60);
  const result = await runAction(ctx, body.action, body.input);
  return NextResponse.json({ ok: true, result: result ?? null });
});
