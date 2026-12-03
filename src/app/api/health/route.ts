import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb, dbKind } from "@/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    await db.execute(sql`select 1`);
    return NextResponse.json({ ok: true, database: dbKind() });
  } catch (e) {
    console.error("[health] database check failed", e);
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
