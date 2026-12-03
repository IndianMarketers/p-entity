import { NextResponse } from "next/server";
import { withCtx } from "@/server/http";
import { parseUpload, validateUpload, UploadError } from "@/lib/import/parse";
import { rateLimit } from "@/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Parses an uploaded file in memory (never stored on disk) and returns sheets/headers/rows for column mapping. */
export const POST = withCtx(async (ctx, req) => {
  await rateLimit(ctx.db, `upload:${ctx.userId}`, 60, 60);
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw new UploadError("No file uploaded.");
  const allowed = String(form.get("allowed") ?? "xlsx,csv,txt,md,markdown,json").split(",");
  validateUpload(file.name, file.size, allowed);
  const parsed = await parseUpload(file.name, await file.arrayBuffer());
  if (parsed.kind === "text") return NextResponse.json({ ok: true, result: { kind: "text", filename: file.name, text: parsed.text.slice(0, 500000) } });
  return NextResponse.json({
    ok: true,
    result: {
      kind: "table",
      filename: file.name,
      sheets: parsed.sheets.map((s) => ({ name: s.name, headers: s.headers, rows: s.rows, rowNumbers: s.rowNumbers })),
    },
  });
});
