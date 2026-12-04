"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronsUpDown, Columns3, Search, ChevronLeft, ChevronRight, Filter } from "lucide-react";
import { Checkbox, cn, Input, Select, Button, EmptyState } from "./ui";

export interface Column<T> {
  key: string;
  header: string;
  /** value used for sorting, searching, filtering */
  value: (row: T) => string | number | null | undefined;
  cell?: (row: T) => React.ReactNode;
  sortable?: boolean;
  filter?: boolean;
  hidden?: boolean;
  width?: number;
  className?: string;
  /** do not include in text search */
  noSearch?: boolean;
  /** let a long header wrap onto several lines (width is then the column's max width too) */
  wrapHeader?: boolean;
  /** tooltip on the header */
  headerTitle?: string;
}

export function DataTable<T>({
  rows,
  columns,
  rowId,
  bulkActions,
  toolbar,
  pageSize = 50,
  empty,
  storageKey,
  maxHeight = "calc(100vh - 260px)",
  initialSort,
  rowClassName,
  dense,
  onSelectionChange,
}: {
  /** called whenever the ticked rows change (e.g. to feed an AI step's "ticked rows" mode) */
  onSelectionChange?: (ids: string[]) => void;
  rows: T[];
  columns: Column<T>[];
  rowId: (row: T) => string;
  bulkActions?: (selectedIds: string[], clear: () => void) => React.ReactNode;
  toolbar?: React.ReactNode;
  pageSize?: number;
  empty?: React.ReactNode;
  storageKey?: string;
  maxHeight?: string;
  initialSort?: { key: string; dir: "asc" | "desc" };
  rowClassName?: (row: T) => string;
  dense?: boolean;
}) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(initialSort ?? null);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(pageSize);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(columns.filter((c) => c.hidden).map((c) => c.key)));
  const [showFilters, setShowFilters] = useState(false);
  const filterCols = columns.filter((c) => c.filter);
  const activeFilters = Object.values(filters).filter(Boolean).length;

  useEffect(() => {
    if (!storageKey) return;
    try {
      const raw = localStorage.getItem(`pe-cols-v2:${storageKey}`);
      if (raw) setHidden(new Set(JSON.parse(raw)));
    } catch {
      /* ignore */
    }
  }, [storageKey]);
  const toggleCol = (k: string) => {
    const n = new Set(hidden);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    setHidden(n);
    try {
      if (storageKey) localStorage.setItem(`pe-cols-v2:${storageKey}`, JSON.stringify([...n]));
    } catch {
      /* ignore */
    }
  };

  const filterOptions = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const c of columns.filter((x) => x.filter)) out[c.key] = [...new Set(rows.map((r) => String(c.value(r) ?? "")))].sort();
    return out;
  }, [rows, columns]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let out = rows.filter((r) => {
      for (const [k, v] of Object.entries(filters)) {
        if (!v) continue;
        const col = columns.find((c) => c.key === k);
        if (col && String(col.value(r) ?? "") !== v) return false;
      }
      if (!needle) return true;
      return columns.some((c) => !c.noSearch && String(c.value(r) ?? "").toLowerCase().includes(needle));
    });
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      if (col) {
        out = [...out].sort((a, b) => {
          const va = col.value(a),
            vb = col.value(b);
          const na = typeof va === "number",
            nb = typeof vb === "number";
          let cmp: number;
          if (va === null || va === undefined || va === "") cmp = 1;
          else if (vb === null || vb === undefined || vb === "") cmp = -1;
          else if (na && nb) cmp = (va as number) - (vb as number);
          else cmp = String(va).localeCompare(String(vb), undefined, { numeric: true });
          return sort.dir === "asc" ? cmp : -cmp;
        });
      }
    }
    return out;
  }, [rows, q, filters, sort, columns]);

  useEffect(() => setPage(0), [q, filters, size]);
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const pageRows = filtered.slice(page * size, page * size + size);
  const visibleCols = columns.filter((c) => !hidden.has(c.key));
  const filteredIds = filtered.map(rowId);
  const allSelected = filteredIds.length > 0 && filteredIds.every((id) => selected.has(id));
  const someSelected = filteredIds.some((id) => selected.has(id));
  const selIds = [...selected].filter((id) => rows.some((r) => rowId(r) === id));
  const clear = () => setSelected(new Set());
  const selKey = selIds.join(",");
  useEffect(() => {
    onSelectionChange?.(selKey ? selKey.split(",") : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selKey]);

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-card dark:border-slate-800 dark:bg-slate-900/70">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-2.5 dark:border-slate-800">
        <div className="relative w-64 max-w-full">
          <Search className="pointer-events-none absolute top-2 left-2 h-4 w-4 text-slate-400" />
          <Input aria-label="Search table" placeholder="Search..." value={q} onChange={(e) => setQ(e.target.value)} className="pl-7" />
        </div>
        {filterCols.length > 3 && (
          <Button size="sm" variant={showFilters ? "outline" : "secondary"} aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}>
            <Filter className="h-3.5 w-3.5" /> Filters{activeFilters ? ` (${activeFilters})` : ""}
          </Button>
        )}
        {(showFilters || filterCols.length <= 3) &&
          filterCols.map((c) => (
            <div key={c.key} className="flex items-center gap-1">
              <Filter className="h-3.5 w-3.5 text-slate-400" />
              <Select aria-label={`Filter by ${c.header}`} value={filters[c.key] ?? ""} onChange={(e) => setFilters({ ...filters, [c.key]: e.target.value })} className="h-7 w-auto max-w-[180px] text-xs">
                <option value="">{c.header}: all</option>
                {filterOptions[c.key]?.map((o) => (
                  <option key={o} value={o}>
                    {o || "(blank)"}
                  </option>
                ))}
              </Select>
            </div>
          ))}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {toolbar}
          <ColumnsMenu>
            <summary className="flex h-7 cursor-pointer list-none items-center gap-1 rounded-md border border-slate-200 px-2 text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">
              <Columns3 className="h-3.5 w-3.5" /> Columns
            </summary>
            <div className="absolute right-0 z-30 mt-1 max-h-80 w-56 overflow-y-auto rounded-md border border-slate-200 bg-white p-2 shadow-lg dark:border-slate-700 dark:bg-slate-900">
              {columns.map((c) => (
                <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-slate-50 dark:hover:bg-slate-800">
                  <Checkbox checked={!hidden.has(c.key)} onChange={() => toggleCol(c.key)} label={c.header} />
                  {c.header}
                </label>
              ))}
            </div>
          </ColumnsMenu>
        </div>
      </div>
      {bulkActions && selIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-brand-100 bg-brand-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-800/60">
          <span className="font-medium">{selIds.length} selected</span>
          {bulkActions(selIds, clear)}
          <Button size="xs" variant="ghost" onClick={clear}>
            Clear selection
          </Button>
        </div>
      )}
      {rows.length === 0 ? (
        <div className="p-4">{empty ?? <EmptyState title="No records yet" />}</div>
      ) : (
        <div className="scroll-thin overflow-auto" style={{ maxHeight }}>
          <table className="w-full border-separate border-spacing-0 text-left">
            <thead className="sticky top-0 z-20">
              <tr>
                {bulkActions && (
                  <th className="sticky left-0 z-20 w-8 border-b border-slate-200 bg-slate-50 px-2.5 py-2 dark:border-slate-700 dark:bg-slate-800">
                    <Checkbox
                      label="Select all filtered rows"
                      checked={allSelected}
                      indeterminate={!allSelected && someSelected}
                      onChange={(v) => {
                        const n = new Set(selected);
                        for (const id of filteredIds) {
                          if (v) n.add(id);
                          else n.delete(id);
                        }
                        setSelected(n);
                      }}
                    />
                  </th>
                )}
                {visibleCols.map((c) => (
                  <th
                    key={c.key}
                    scope="col"
                    style={c.width ? (c.wrapHeader ? { minWidth: c.width, maxWidth: c.width } : { minWidth: c.width }) : undefined}
                    title={c.headerTitle}
                    className={cn(
                      "border-b border-slate-200 bg-slate-50/95 px-2.5 py-2.5 text-[11px] font-semibold tracking-wide text-slate-500 backdrop-blur dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
                      c.wrapHeader ? "align-bottom leading-tight whitespace-normal" : "whitespace-nowrap uppercase",
                    )}
                    aria-sort={sort?.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
                  >
                    {c.sortable !== false ? (
                      <button
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                        onClick={() => setSort(sort?.key === c.key ? (sort.dir === "asc" ? { key: c.key, dir: "desc" } : null) : { key: c.key, dir: "asc" })}
                      >
                        {c.header}
                        {sort?.key === c.key ? sort.dir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" /> : <ChevronsUpDown className="h-3 w-3 opacity-40" />}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((r) => {
                const id = rowId(r);
                return (
                  <tr key={id} className={cn("group hover:bg-slate-50/80 dark:hover:bg-slate-800/40", selected.has(id) && "bg-brand-50/60 dark:bg-slate-800/60", rowClassName?.(r))}>
                    {bulkActions && (
                      <td className="sticky left-0 border-b border-slate-100 bg-inherit px-2.5 align-top dark:border-slate-800" style={{ paddingTop: dense ? 6 : 9 }}>
                        <Checkbox
                          label={`Select row ${id}`}
                          checked={selected.has(id)}
                          onChange={(v) => {
                            const n = new Set(selected);
                            if (v) n.add(id);
                            else n.delete(id);
                            setSelected(n);
                          }}
                        />
                      </td>
                    )}
                    {visibleCols.map((c) => (
                      <td key={c.key} className={cn("border-b border-slate-100 px-2.5 align-top dark:border-slate-800", dense ? "py-1" : "py-2", c.className)}>
                        {c.cell ? c.cell(r) : <span>{String(c.value(r) ?? "")}</span>}
                      </td>
                    ))}
                  </tr>
                );
              })}
              {pageRows.length === 0 && (
                <tr>
                  <td colSpan={visibleCols.length + 1} className="px-3 py-8 text-center text-xs text-slate-500">
                    No rows match the current search or filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-3 py-2 text-xs text-slate-500 dark:border-slate-800">
        <span>
          {filtered.length === rows.length ? `${rows.length} rows` : `${filtered.length} of ${rows.length} rows`}
        </span>
        <div className="flex items-center gap-2">
          <Select aria-label="Rows per page" value={size} onChange={(e) => setSize(Number(e.target.value))} className="h-7 w-auto text-xs">
            {[25, 50, 100, 250, 1000].map((n) => (
              <option key={n} value={n}>
                {n} / page
              </option>
            ))}
          </Select>
          <Button size="xs" aria-label="Previous page" disabled={page === 0} onClick={() => setPage(page - 1)}>
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <span>
            Page {page + 1} / {pages}
          </span>
          <Button size="xs" aria-label="Next page" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Inline editable text cell (commits on blur / Enter). */
export function EditableText({ value, onSave, multiline, placeholder, disabled }: { value: string; onSave: (v: string) => Promise<unknown> | void; multiline?: boolean; placeholder?: string; disabled?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  if (!editing || disabled)
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => setEditing(true)}
        className="block w-full rounded px-1 py-0.5 text-left whitespace-pre-wrap hover:bg-slate-100 disabled:hover:bg-transparent dark:hover:bg-slate-800"
        title={disabled ? undefined : "Click to edit"}
      >
        {value || <span className="text-slate-400">{placeholder ?? "Add..."}</span>}
      </button>
    );
  const commit = async () => {
    setEditing(false);
    if (draft !== value) await onSave(draft);
  };
  return multiline ? (
    <textarea
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Escape" && (setDraft(value), setEditing(false))}
      className="w-full min-w-[220px] rounded border border-brand-500 bg-white p-1 text-[13px] dark:bg-slate-900"
      rows={3}
    />
  ) : (
    <input
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") {
          setDraft(value);
          setEditing(false);
        }
      }}
      className="w-full min-w-[140px] rounded border border-brand-500 bg-white px-1 py-0.5 text-[13px] dark:bg-slate-900"
    />
  );
}

/** Dropdown for showing/hiding columns: closes on Escape or a click outside it. */
function ColumnsMenu({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      const el = ref.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener("keydown", close);
    document.addEventListener("mousedown", close);
    return () => {
      document.removeEventListener("keydown", close);
      document.removeEventListener("mousedown", close);
    };
  }, []);
  return (
    <details ref={ref} className="relative">
      {children}
    </details>
  );
}