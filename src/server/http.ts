import { NextResponse } from "next/server";
import { AppError } from "./errors";
import { requireCtx } from "./session";
import type { Ctx } from "./access";
import type { SessionUser } from "./session";
import { ensureRunner } from "./jobs";

export function errorResponse(e: unknown) {
  if (e instanceof AppError) return NextResponse.json({ error: e.message, code: e.code, details: e.details }, { status: e.status });
  const err = e as Error;
  if (err?.name === "ZodError") return NextResponse.json({ error: "Invalid input", details: (err as unknown as { issues: unknown }).issues }, { status: 400 });
  if (err?.name === "UnsafeUrlError" || err?.constructor?.name === "UnsafeUrlError") return NextResponse.json({ error: err.message, code: "unsafe_url" }, { status: 400 });
  if (err?.constructor?.name === "UploadError") return NextResponse.json({ error: err.message, code: "upload" }, { status: 400 });
  console.error("[api] unexpected error", e);
  return NextResponse.json({ error: process.env.NODE_ENV === "production" ? "Unexpected server error." : `Unexpected server error: ${err?.message ?? String(e)}` }, { status: 500 });
}

/** Same-origin check for state-changing requests (CSRF defence in addition to SameSite=Lax cookies). */
export function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    if (new URL(origin).host !== host) throw new AppError("Cross-origin request rejected.", 403, "csrf");
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError("Invalid origin.", 403, "csrf");
  }
}

export function withCtx(handler: (ctx: Ctx & { user: SessionUser }, req: Request) => Promise<Response>) {
  return async (req: Request) => {
    try {
      if (req.method !== "GET") assertSameOrigin(req);
      const ctx = await requireCtx();
      ensureRunner();
      return await handler(ctx, req);
    } catch (e) {
      return errorResponse(e);
    }
  };
}
