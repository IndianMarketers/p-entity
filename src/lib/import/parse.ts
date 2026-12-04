/**
 * Spreadsheet parsing for imports (XLSX via ExcelJS, CSV via PapaParse, TXT/MD/JSON as text).
 * All content is treated as untrusted data.
 */
import ExcelJS from "exceljs";
import Papa from "papaparse";

export const ALLOWED_UPLOAD_EXT = ["xlsx", "csv", "txt", "md", "markdown", "json"] as const;

/** Upload limit in MB. Vercel functions reject request bodies over 4.5 MB, so the default is 4 there. */
export const maxUploadMb = () => Number(process.env.MAX_UPLOAD_MB || (process.env.VERCEL ? 4 : 10));

export function maxUploadBytes() {
  return maxUploadMb() * 1024 * 1024;
}

export class UploadError extends Error {}

export function fileExtension(name: string): string {
  return (name.split(".").pop() ?? "").toLowerCase();
}

export function validateUpload(name: string, size: number, allowed: readonly string[] = ALLOWED_UPLOAD_EXT) {
  const ext = fileExtension(name);
  if (!allowed.includes(ext)) throw new UploadError(`Unsupported file type ".${ext}". Allowed: ${allowed.join(", ")}.`);
  if (size <= 0) throw new UploadError("The file is empty.");
  if (size > maxUploadBytes()) throw new UploadError(`File exceeds the ${maxUploadMb()} MB limit.`);
}

export interface ParsedSheet {
  name: string;
  headers: string[];
  rows: Array<Record<string, string>>;
  rowNumbers: number[]; // original 1-based spreadsheet row numbers
}

function cellToString(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("richText" in v && Array.isArray(v.richText)) return v.richText.map((r) => r.text).join("");
    if ("text" in v && typeof v.text === "string") return v.text; // hyperlink
    if ("result" in v) return cellToString((v as { result: ExcelJS.CellValue }).result); // formula -> cached result
    if ("error" in v) return "";
  }
  return String(v);
}

function uniqueHeaders(raw: string[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((h, i) => {
    let base = (h ?? "").toString().trim() || `Column ${i + 1}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    if (n > 0) base = `${base} (${n + 1})`;
    return base;
  });
}

export async function parseXlsx(buf: ArrayBuffer | Buffer): Promise<ParsedSheet[]> {
  const wb = new ExcelJS.Workbook();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await wb.xlsx.load(buf as any);
  const sheets: ParsedSheet[] = [];
  wb.eachSheet((ws) => {
    // find header row = first non-empty row
    let headerRowNum = 0;
    for (let r = 1; r <= Math.min(ws.rowCount, 20); r++) {
      const row = ws.getRow(r);
      const vals = (row.values as ExcelJS.CellValue[]).slice(1).map(cellToString);
      if (vals.some((v) => v.trim())) {
        headerRowNum = r;
        break;
      }
    }
    if (!headerRowNum) {
      sheets.push({ name: ws.name, headers: [], rows: [], rowNumbers: [] });
      return;
    }
    const headerVals = (ws.getRow(headerRowNum).values as ExcelJS.CellValue[]).slice(1).map(cellToString);
    const colCount = Math.max(headerVals.length, ws.columnCount);
    const headers = uniqueHeaders(Array.from({ length: colCount }, (_, i) => headerVals[i] ?? ""));
    const rows: Array<Record<string, string>> = [];
    const rowNumbers: number[] = [];
    for (let r = headerRowNum + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const rec: Record<string, string> = {};
      let any = false;
      for (let c = 1; c <= colCount; c++) {
        const s = cellToString(row.getCell(c).value).trim();
        if (s) any = true;
        rec[headers[c - 1]] = s;
      }
      if (any) {
        rows.push(rec);
        rowNumbers.push(r);
      }
    }
    sheets.push({ name: ws.name, headers, rows, rowNumbers });
  });
  return sheets;
}

export function parseCsv(text: string, name = "CSV"): ParsedSheet {
  const clean = text.replace(/^﻿/, "");
  const res = Papa.parse<string[]>(clean, { skipEmptyLines: "greedy" });
  const data = res.data as string[][];
  if (data.length === 0) return { name, headers: [], rows: [], rowNumbers: [] };
  const headers = uniqueHeaders(data[0].map((h) => String(h ?? "")));
  const rows: Array<Record<string, string>> = [];
  const rowNumbers: number[] = [];
  for (let i = 1; i < data.length; i++) {
    const rec: Record<string, string> = {};
    headers.forEach((h, j) => (rec[h] = String(data[i][j] ?? "").trim()));
    if (Object.values(rec).some(Boolean)) {
      rows.push(rec);
      rowNumbers.push(i + 1);
    }
  }
  return { name, headers, rows, rowNumbers };
}

export async function parseUpload(name: string, buf: ArrayBuffer): Promise<{ kind: "table"; sheets: ParsedSheet[] } | { kind: "text"; text: string }> {
  const ext = fileExtension(name);
  if (ext === "xlsx") return { kind: "table", sheets: await parseXlsx(buf) };
  const text = new TextDecoder("utf-8").decode(buf);
  if (ext === "csv") return { kind: "table", sheets: [parseCsv(text, name)] };
  if (ext === "json") {
    try {
      JSON.parse(text);
    } catch {
      throw new UploadError("The JSON file is not valid JSON.");
    }
  }
  return { kind: "text", text };
}
