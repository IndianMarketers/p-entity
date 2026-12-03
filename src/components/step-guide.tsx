"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ChevronDown, Info, MoreHorizontal } from "lucide-react";
import { STEPS, STATUS_TEXT, stepHref } from "@/lib/steps";
import { useApp } from "./app-shell";
import { Badge, cn } from "./ui";

const STATUS_BADGE: Record<string, string> = { done: "approved", attention: "requires_review", progress: "in_progress", failed: "failed", todo: "", skipped: "skipped" };

/** "What to do here" box shown at the top of every project step. */
export function StepGuide({ step, children }: { step: string; children?: React.ReactNode }) {
  const { active, stepStatus } = useApp();
  const idx = STEPS.findIndex((s) => s.key === step);
  const def = STEPS[idx];
  const [open, setOpen] = useState(true);
  const storageKey = `pe-guide-${step}`;
  useEffect(() => {
    try {
      if (localStorage.getItem(storageKey) === "closed") setOpen(false);
    } catch {
      /* ignore */
    }
  }, [storageKey]);
  if (!def || !active) return null;
  const status = stepStatus[def.key] ?? "todo";
  const prev = STEPS[idx - 1];
  const next = STEPS[idx + 1];
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(storageKey, open ? "closed" : "open");
    } catch {
      /* ignore */
    }
  };
  return (
    <div className="mb-5 rounded-lg border border-brand-100 bg-brand-50/60 dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
        <span className="rounded-full bg-brand-700 px-2 py-0.5 text-[11px] font-semibold text-white">
          Step {idx + 1} of {STEPS.length}
        </span>
        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{def.label}</span>
        {def.optional && <span className="text-xs text-slate-500">(optional – you can skip it on the project page)</span>}
        <Badge status={STATUS_BADGE[status] || undefined}>{STATUS_TEXT[status]}</Badge>
        <button onClick={toggle} className="ml-auto flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200" aria-expanded={open}>
          {open ? "Hide help" : "Show help"} <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
        </button>
      </div>
      {open && (
        <div className="grid gap-3 border-t border-brand-100 px-4 py-3 md:grid-cols-[1fr_auto] dark:border-slate-700">
          <div>
            <p className="text-[13px] text-slate-700 dark:text-slate-300">{def.what}</p>
            <ol className="mt-2 space-y-1">
              {def.todo.map((t, i) => (
                <li key={i} className="flex gap-2 text-[13px] text-slate-800 dark:text-slate-200">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white text-[11px] font-semibold text-brand-700 ring-1 ring-brand-200 dark:bg-slate-800 dark:text-brand-100 dark:ring-slate-600">{i + 1}</span>
                  {t}
                </li>
              ))}
            </ol>
            {def.why && (
              <details className="mt-2 text-xs text-slate-500">
                <summary className="flex cursor-pointer list-none items-center gap-1 hover:text-slate-700 dark:hover:text-slate-300">
                  <Info className="h-3.5 w-3.5" /> Why it works this way
                </summary>
                <p className="mt-1 max-w-3xl">{def.why}</p>
              </details>
            )}
            {children}
          </div>
          <div className="flex items-end gap-2 md:flex-col md:items-end md:justify-end">
            {prev && (
              <Link href={stepHref(prev, active.projectId, active.clientId)} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
                <ArrowLeft className="h-3.5 w-3.5" /> {prev.label}
              </Link>
            )}
            {next && (
              <Link href={stepHref(next, active.projectId, active.clientId)} className="inline-flex h-8 items-center gap-1 rounded-md bg-brand-700 px-3 text-[13px] font-medium text-white hover:bg-brand-800">
                Next: {next.label} <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Groups secondary actions (imports, manual add, advanced) behind one "More" button. */
export function MoreMenu({ items, label = "More" }: { items: Array<{ label: string; onClick: () => void; hint?: string; disabled?: boolean } | null | false>; label?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const list = items.filter(Boolean) as Array<{ label: string; onClick: () => void; hint?: string; disabled?: boolean }>;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-[13px] font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
      >
        <MoreHorizontal className="h-4 w-4" /> {label}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-1 w-64 rounded-md border border-slate-200 bg-white p-1 shadow-lg dark:border-slate-700 dark:bg-slate-900">
          {list.map((it) => (
            <button
              key={it.label}
              role="menuitem"
              disabled={it.disabled}
              onClick={() => {
                setOpen(false);
                it.onClick();
              }}
              className="block w-full rounded px-2.5 py-1.5 text-left text-[13px] hover:bg-slate-100 disabled:opacity-50 dark:hover:bg-slate-800"
            >
              {it.label}
              {it.hint && <span className="block text-[11px] text-slate-500">{it.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
