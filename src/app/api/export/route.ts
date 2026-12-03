import { and, eq } from "drizzle-orm";
import { withCtx } from "@/server/http";
import { buildWorkbook, buildSingleSheet } from "@/server/services/export";
import { importHistory } from "@/db/schema";
import { toCsv } from "@/lib/security/spreadsheet";
import { notFound, badRequest } from "@/server/errors";
import { loadClient, loadProject } from "@/server/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const attach = (name: string) => `attachment; filename="${name.replace(/"/g, "")}"`;

/**
 * GET /api/export?type=workbook&projectId=...
 * GET /api/export?type=sheet&projectId=...&sheet=06 Prompt Mapping&format=csv|xlsx
 * GET /api/export?type=rejected&importId=...   (rejected / malformed import rows as CSV)
 */
export const GET = withCtx(async (ctx, req) => {
  const url = new URL(req.url);
  const type = url.searchParams.get("type");
  if (type === "workbook") {
    const projectId = url.searchParams.get("projectId") ?? "";
    const { buffer, filename } = await buildWorkbook(ctx, projectId);
    return new Response(new Uint8Array(buffer), { headers: { "content-type": XLSX, "content-disposition": attach(filename) } });
  }
  if (type === "sheet") {
    const projectId = url.searchParams.get("projectId") ?? "";
    const format = url.searchParams.get("format") === "xlsx" ? "xlsx" : "csv";
    const r = await buildSingleSheet(ctx, projectId, url.searchParams.get("sheet") ?? "", format);
    return new Response(new Uint8Array(r.body), { headers: { "content-type": r.contentType, "content-disposition": attach(r.filename) } });
  }
  if (type === "rejected") {
    const importId = url.searchParams.get("importId") ?? "";
    const [h] = await ctx.db.select().from(importHistory).where(and(eq(importHistory.id, importId), eq(importHistory.workspaceId, ctx.workspaceId))).limit(1);
    if (!h) throw notFound("Import");
    if (h.projectId) await loadProject(ctx, h.projectId);
    else if (h.clientId) await loadClient(ctx, h.clientId);
    const keys = [...new Set(h.rejected.flatMap((r) => Object.keys(r.data)))];
    const csv = toCsv(["Row", "Reason", ...keys], h.rejected.map((r) => [r.row, r.reason, ...keys.map((k) => r.data[k] ?? "")]));
    return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": attach(`rejected-rows-${h.kind}-${h.id.slice(0, 8)}.csv`) } });
  }
  throw badRequest("Unknown export type.");
});
