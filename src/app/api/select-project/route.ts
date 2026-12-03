import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { withCtx } from "@/server/http";
import { loadProject } from "@/server/access";

export const runtime = "nodejs";

/** Remembers the active client/project workspace (validated against access rights). */
export const POST = withCtx(async (ctx, req) => {
  const { projectId } = (await req.json()) as { projectId?: string };
  const jar = await cookies();
  if (!projectId) {
    jar.delete("pe_project");
    return NextResponse.json({ ok: true });
  }
  await loadProject(ctx, projectId);
  jar.set("pe_project", projectId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 90 });
  return NextResponse.json({ ok: true });
});
