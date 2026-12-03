import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticate, createSession } from "@/server/session";
import { errorResponse, assertSameOrigin } from "@/server/http";
import { getDb } from "@/db";
import { rateLimit } from "@/server/rate-limit";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const body = z.object({ email: z.string().email(), password: z.string().min(1).max(200) }).parse(await req.json());
    const db = await getDb();
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
    await rateLimit(db, `login:${ip}`, 10, 300);
    await rateLimit(db, `login:${body.email.toLowerCase()}`, 10, 300);
    const userId = await authenticate(body.email, body.password);
    await createSession(userId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
