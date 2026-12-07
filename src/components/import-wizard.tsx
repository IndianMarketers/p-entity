"use client";
import { useMemo, useState } from "react";
import Papa from "papaparse";
import { Upload, FileSpreadsheet, Download } from "lucide-react";
import { Button, Dialog, Notice, Select, Textarea, Label, Tabs, Checkbox } from "./ui";
import { IMPORT_SPECS, autoMapColumns, applyMapping, detectVariableColumns, templateCsv, type ImportKind } from "@/lib/import/specs";
import { uploadForParse, useAction } from "./rpc";

type Sheet = { name: string; headers: string[]; rows: Array<Record<string, string>>; rowNumbers: number[] };
interface ImportResult {
  importId?: string;
  total?: number;
  inserted?: number;
  created?: number;
  imported?: number;
  rejected: Array<{ row: number; reason: string }>;
  [k: string]: unknown;
}

export function ImportWizard({
  kind,
  action,
  scope,
  open,
  onClose,
  allowApprove,
}: {
  kind: ImportKind;
  action: string;
  scope: Record<string, string>;
  open: boolean;
  onClose: () => void;
  allowApprove?: boolean;
}) {
  const spec = IMPORT_SPECS[kind];
  const { run, busy } = useAction();
  const [source, setSource] = useState<"file" | "paste">("file");
  const [filename, setFilename] = useState("");
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [paste, setPaste] = useState("");
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [markApproved, setMarkApproved] = useState(false);

  const sheet = sheets[sheetIdx];
  const reset = () => {
    setSheets([]);
    setMapping({});
    setResult(null);
    setError("");
    setFilename("");
    setPaste("");
  };
  const pick = (ss: Sheet[], name: string) => {
    setSheets(ss);
    setFilename(name);
    const idx = Math.max(0, ss.findIndex((s) => s.rows.length > 0));
    setSheetIdx(idx);
    setMapping(autoMapColumns(spec, ss[idx]?.headers ?? []));
  };

  const mapped = useMemo(() => (sheet ? sheet.rows.map((r, i) => ({ rowNumber: sheet.rowNumbers[i], data: applyMapping(r, mapping), raw: r })) : []), [sheet, mapping]);
  const required = spec.fields.filter((f) => f.required);
  const missingRequiredMapping = required.filter((f) => !mapping[f.key]);
  const rowIssues = useMemo(() => {
    const issues = new Map<number, string>();
    const seen = new Map<string, number>();
    for (const m of mapped) {
      const miss = required.filter((f) => !m.data[f.key]?.trim());
      if (miss.length) issues.set(m.rowNumber, `Missing ${miss.map((f) => f.label).join(", ")}`);
      const key = (m.data.code || m.data.prompt || m.data.name || "").trim().toLowerCase();
      if (key) {
        if (seen.has(key) && !issues.has(m.rowNumber)) issues.set(m.rowNumber, `Duplicate of row ${seen.get(key)} (kept, flagged)`);
        else seen.set(key, m.rowNumber);
      }
    }
    return issues;
  }, [mapped, required]);
  const varCols = kind === "weightings" && sheet ? detectVariableColumns(sheet.headers) : {};

  const submit = async () => {
    if (!sheet) return;
    const meta = { filename, sheet: sheet.name, mapping, ...(allowApprove ? { markApproved } : {}) };
    const payload =
      kind === "weightings"
        ? { ...scope, headers: sheet.headers, rows: mapped, meta }
        : { ...scope, rows: mapped.map(({ rowNumber, data }) => ({ rowNumber, data })), meta };
    const r = await run<ImportResult>(action, payload, { success: "Import finished" });
    setResult(r);
  };

  return (
    <Dialog open={open} onClose={() => (reset(), onClose())} title={`Import: ${spec.title}`} description={spec.description} wide="xl">
      {result ? (
        <div className="space-y-3">
          <Notice tone={result.rejected?.length ? "warn" : "ok"} title="Import summary">
            <ul className="list-inside list-disc">
              {Object.entries(result)
                .filter(([k, v]) => k !== "rejected" && k !== "importId" && (typeof v === "number" || typeof v === "boolean" || typeof v === "string"))
                .map(([k, v]) => (
                  <li key={k}>
                    {k.replace(/([A-Z])/g, " $1").toLowerCase()}: <b>{String(v)}</b>
                  </li>
                ))}
              <li>
                rejected rows: <b>{result.rejected?.length ?? 0}</b>
              </li>
            </ul>
          </Notice>
          {Array.isArray(result.errors) && (result.errors as string[]).length > 0 && <Notice tone="warn">{(result.errors as string[]).join(" ")}</Notice>}
          {result.rejected?.length > 0 && (
            <div>
              <div className="max-h-56 overflow-y-auto rounded border border-slate-200 text-xs dark:border-slate-700">
                {result.rejected.slice(0, 200).map((r, i) => (
                  <div key={i} className="border-b border-slate-100 px-2 py-1 dark:border-slate-800">
                    Row {r.row}: {r.reason}
                  </div>
                ))}
              </div>
              {result.importId && (
                <a className="mt-2 inline-flex items-center gap-1 text-xs text-brand-600 underline" href={`/api/export?type=rejected&importId=${result.importId}`}>
                  <Download className="h-3 w-3" /> Download rejected / malformed rows (CSV)
                </a>
              )}
            </div>
          )}
          <div className="flex gap-2">
            <Button onClick={reset}>Import another file</Button>
            <Button variant="primary" onClick={() => (reset(), onClose())}>
              Done
            </Button>
          </div>
        </div>
      ) : !sheet ? (
        <div className="space-y-4">
          <Tabs
            tabs={[
              { key: "file", label: "Upload XLSX / CSV" },
              { key: "paste", label: "Paste rows" },
            ]}
            value={source}
            onChange={(k) => setSource(k as "file" | "paste")}
          />
          {source === "file" ? (
            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-200 px-6 py-10 text-center hover:border-brand-200 hover:bg-brand-50/40 dark:border-slate-700">
              <Upload className="h-6 w-6 text-slate-400" />
              <span className="text-sm font-medium">{uploading ? "Parsing..." : "Choose an .xlsx or .csv file"}</span>
              <span className="text-xs text-slate-500">Files are parsed in memory and treated as untrusted data. Max {process.env.NEXT_PUBLIC_MAX_UPLOAD_MB ?? 10} MB.</span>
              <input
                type="file"
                accept=".xlsx,.csv"
                className="sr-only"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  setUploading(true);
                  setError("");
                  try {
                    const r = await uploadForParse(f, ["xlsx", "csv"]);
                    if (r.kind !== "table") throw new Error("Not a table file");
                    pick(r.sheets, r.filename);
                  } catch (err) {
                    setError((err as Error).message);
                  } finally {
                    setUploading(false);
                    e.target.value = "";
                  }
                }}
              />
            </label>
          ) : (
            <div>
              <Label hint="(first line = headers; comma or tab separated)">Paste spreadsheet rows</Label>
              <Textarea value={paste} onChange={(e) => setPaste(e.target.value)} className="h-48 font-mono text-xs" />
              <Button
                className="mt-2"
                variant="primary"
                disabled={!paste.trim()}
                onClick={() => {
                  const res = Papa.parse<string[]>(paste.trim(), { skipEmptyLines: "greedy" });
                  const data = res.data as string[][];
                  if (data.length < 2) return setError("Paste a header row and at least one data row.");
                  const headers = data[0].map((h, i) => h.trim() || `Column ${i + 1}`);
                  const rows = data.slice(1).map((r) => Object.fromEntries(headers.map((h, i) => [h, (r[i] ?? "").trim()])));
                  pick([{ name: "Pasted", headers, rows, rowNumbers: rows.map((_, i) => i + 2) }], "pasted-rows");
                }}
              >
                Parse pasted rows
              </Button>
            </div>
          )}
          {error && <Notice tone="error">{error}</Notice>}
          <div className="rounded border border-slate-200 p-3 text-xs dark:border-slate-700">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="font-medium text-slate-700 dark:text-slate-200">Column headers for your file (* = required, the rest are optional)</div>
              <Button
                size="sm"
                onClick={() => {
                  const blob = new Blob([templateCsv(kind)], { type: "text/csv;charset=utf-8" });
                  const a = document.createElement("a");
                  a.href = URL.createObjectURL(blob);
                  a.download = `${spec.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-template.csv`;
                  a.click();
                  URL.revokeObjectURL(a.href);
                }}
              >
                <Download className="h-3.5 w-3.5" /> Download template
              </Button>
            </div>
            <table className="w-full">
              <tbody>
                {spec.fields.map((f) => (
                  <tr key={f.key} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="py-1 pr-3 font-mono font-medium whitespace-nowrap">
                      {f.label}
                      {f.required && " *"}
                    </td>
                    <td className="py-1 text-slate-500">
                      {f.help ? `${f.help}. ` : ""}
                      {f.example && <>e.g. {f.example}</>}
                    </td>
                  </tr>
                ))}
                {kind === "weightings" && (
                  <tr className="border-t border-slate-100 dark:border-slate-800">
                    <td className="py-1 pr-3 font-mono font-medium">V1, V2 ...</td>
                    <td className="py-1 text-slate-500">One column per factor code, Yes or No</td>
                  </tr>
                )}
              </tbody>
            </table>
            <div className="mt-2 text-slate-500">Header names do not have to match exactly; you can match columns on the next screen.</div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex items-center gap-2 text-sm">
              <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> <b>{filename}</b>
            </div>
            {sheets.length > 1 && (
              <div>
                <Label>Worksheet</Label>
                <Select
                  value={sheetIdx}
                  onChange={(e) => {
                    const i = Number(e.target.value);
                    setSheetIdx(i);
                    setMapping(autoMapColumns(spec, sheets[i].headers));
                  }}
                >
                  {sheets.map((s, i) => (
                    <option key={s.name} value={i}>
                      {s.name} ({s.rows.length} rows)
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <Button size="sm" variant="ghost" onClick={reset}>
              Choose a different file
            </Button>
          </div>
          <div>
            <div className="mb-2 text-xs font-semibold">Column mapping</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {spec.fields.map((f) => (
                <div key={f.key}>
                  <Label required={f.required} hint={f.help}>
                    {f.label}
                  </Label>
                  <Select value={mapping[f.key] ?? ""} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value })}>
                    <option value="">- not mapped -</option>
                    {sheet.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </Select>
                </div>
              ))}
            </div>
            {kind === "weightings" && (
              <p className="mt-2 text-xs text-slate-500">
                Detected variable columns: {Object.keys(varCols).length ? Object.entries(varCols).map(([k, h]) => `${k} -> "${h}"`).join(", ") : "none (headers must start with V1, V2 ...)"}
              </p>
            )}
          </div>
          {missingRequiredMapping.length > 0 && <Notice tone="warn">Map the required field(s): {missingRequiredMapping.map((f) => f.label).join(", ")}</Notice>}
          <div>
            <div className="mb-1 text-xs font-semibold">
              Preview ({sheet.rows.length} rows · {rowIssues.size} flagged)
            </div>
            <div className="scroll-thin max-h-72 overflow-auto rounded border border-slate-200 dark:border-slate-700">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800">
                  <tr>
                    <th className="px-2 py-1 text-left">Row</th>
                    {spec.fields
                      .filter((f) => mapping[f.key])
                      .map((f) => (
                        <th key={f.key} className="px-2 py-1 text-left">
                          {f.label}
                        </th>
                      ))}
                    <th className="px-2 py-1 text-left">Validation</th>
                  </tr>
                </thead>
                <tbody>
                  {mapped.slice(0, 50).map((m) => (
                    <tr key={m.rowNumber} className={rowIssues.has(m.rowNumber) ? "bg-amber-50 dark:bg-amber-950/40" : ""}>
                      <td className="px-2 py-1 text-slate-400">{m.rowNumber}</td>
                      {spec.fields
                        .filter((f) => mapping[f.key])
                        .map((f) => (
                          <td key={f.key} className="max-w-[260px] truncate px-2 py-1" title={m.data[f.key]}>
                            {m.data[f.key]}
                          </td>
                        ))}
                      <td className="px-2 py-1 text-amber-700">{rowIssues.get(m.rowNumber) ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {sheet.rows.length > 50 && <p className="mt-1 text-[11px] text-slate-500">Showing first 50 of {sheet.rows.length} rows. All rows are validated server-side.</p>}
          </div>
          {allowApprove && (
            <label className="flex items-center gap-2 text-xs">
              <Checkbox checked={markApproved} onChange={setMarkApproved} label="Mark as approved" /> This file contains an already-approved framework - approve it on import (only if weights total exactly 100%).
            </label>
          )}
          <div className="flex justify-end gap-2">
            <Button onClick={() => (reset(), onClose())}>Cancel</Button>
            <Button variant="primary" loading={!!busy} disabled={missingRequiredMapping.length > 0 || sheet.rows.length === 0} onClick={submit}>
              Confirm import of {sheet.rows.length} rows
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
