/**
 * Spreadsheet formula-injection protection for CSV / XLSX text cells.
 * Any cell beginning with = + - @ TAB or CR is prefixed with a single quote so spreadsheet
 * applications treat it as literal text.
 */
const DANGEROUS = /^[=+\-@\t\r]/;

export function sanitizeCell(value: unknown): unknown {
  if (typeof value !== "string") return value;
  if (DANGEROUS.test(value)) {
    // allow plain negative numbers like "-12.5"
    if (/^-\d+(\.\d+)?$/.test(value)) return value;
    return `'${value}`;
  }
  return value;
}

function csvEscape(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = String(sanitizeCell(typeof v === "object" ? JSON.stringify(v) : v));
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [headers.map(csvEscape).join(",")];
  for (const r of rows) lines.push(r.map(csvEscape).join(","));
  // BOM so Excel opens UTF-8 correctly
  return "﻿" + lines.join("\r\n");
}
