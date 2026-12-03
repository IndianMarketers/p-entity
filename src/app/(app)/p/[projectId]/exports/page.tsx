import { desc, eq } from "drizzle-orm";
import { FileSpreadsheet, FileText } from "lucide-react";
import { projectPage } from "@/server/page";
import { SHEET_KEYS } from "@/server/services/export";
import * as s from "@/db/schema";
import { Card, PageHeader, Notice } from "@/components/ui";

export const metadata = { title: "Exports" };

export default async function ExportsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx, client, project } = await projectPage(projectId);
  const history = await ctx.db.select().from(s.exportJobs).where(eq(s.exportJobs.projectId, projectId)).orderBy(desc(s.exportJobs.createdAt)).limit(20);
  const imports = await ctx.db.select().from(s.importHistory).where(eq(s.importHistory.projectId, projectId)).orderBy(desc(s.importHistory.createdAt)).limit(20);
  const enc = encodeURIComponent;
  return (
    <>
      <PageHeader eyebrow={`${client.name} / ${project.name}`} title="Exports" description="Professional Excel workbook (14 sheets) and per-sheet CSV / XLSX. CSV cells are protected against spreadsheet formula injection." />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Complete workbook" description="Frozen headers, auto-filters, % formats, conditional status formatting and live weighting formulas. Sheet 13 has blank columns for manual SEO validation.">
          <a href={`/api/export?type=workbook&projectId=${projectId}`} className="inline-flex h-9 items-center gap-2 rounded-md bg-brand-700 px-4 text-sm font-medium text-white hover:bg-brand-800">
            <FileSpreadsheet className="h-4 w-4" /> Download .xlsx workbook
          </a>
          <div className="mt-3">
            <Notice tone="info">All topics are exported as unvalidated hypotheses. No search volume, traffic, ranking or competitor data is generated.</Notice>
          </div>
        </Card>
        <Card title="Individual sheets" className="lg:col-span-2" bodyClassName="p-0">
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {SHEET_KEYS.map((k) => (
              <li key={k} className="flex items-center gap-3 px-4 py-2 text-[13px]">
                <FileText className="h-4 w-4 text-slate-400" />
                <span className="flex-1">{k}</span>
                <a className="text-xs text-brand-600 underline" href={`/api/export?type=sheet&projectId=${projectId}&sheet=${enc(k)}&format=csv`}>
                  CSV
                </a>
                <a className="text-xs text-brand-600 underline" href={`/api/export?type=sheet&projectId=${projectId}&sheet=${enc(k)}&format=xlsx`}>
                  XLSX
                </a>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Export history" className="lg:col-span-2" bodyClassName="p-0">
          {history.length === 0 ? (
            <p className="p-4 text-xs text-slate-500">No exports yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {history.map((h) => (
                <li key={h.id} className="flex gap-3 px-4 py-2">
                  <span className="flex-1">{h.filename}</span>
                  <span className="text-slate-400">{h.createdAt.toLocaleString()}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Import history (this project)" bodyClassName="p-0">
          {imports.length === 0 ? (
            <p className="p-4 text-xs text-slate-500">No imports yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {imports.map((h) => (
                <li key={h.id} className="px-4 py-2">
                  <div className="font-medium">
                    {h.kind} · {h.filename}
                  </div>
                  <div className="text-slate-500">
                    {h.acceptedRows}/{h.totalRows} accepted · {h.rejectedRows} rejected{" "}
                    {h.rejectedRows > 0 && (
                      <a className="text-brand-600 underline" href={`/api/export?type=rejected&importId=${h.id}`}>
                        download rejected rows
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
