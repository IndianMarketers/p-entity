"use client";
import Link from "next/link";
import { Check, CircleDashed, AlertTriangle, Clock, XCircle, SkipForward, RotateCcw, Eye } from "lucide-react";
import { cn, humanize } from "./ui";

export interface StageRow {
  key: string;
  label: string;
  href: string;
  status: string;
  optional: boolean;
  note: string;
}

const ICON: Record<string, React.ReactNode> = {
  approved: <Check className="h-3.5 w-3.5" />,
  completed: <Check className="h-3.5 w-3.5" />,
  requires_review: <Eye className="h-3.5 w-3.5" />,
  in_progress: <Clock className="h-3.5 w-3.5" />,
  failed: <XCircle className="h-3.5 w-3.5" />,
  outdated: <RotateCcw className="h-3.5 w-3.5" />,
  skipped: <SkipForward className="h-3.5 w-3.5" />,
  not_started: <CircleDashed className="h-3.5 w-3.5" />,
};
const COLOR: Record<string, string> = {
  approved: "bg-emerald-600 text-white",
  completed: "bg-emerald-600 text-white",
  requires_review: "bg-amber-500 text-white",
  in_progress: "bg-sky-600 text-white",
  failed: "bg-red-600 text-white",
  outdated: "bg-orange-500 text-white",
  skipped: "bg-slate-300 text-slate-700",
  not_started: "bg-slate-100 text-slate-500 ring-1 ring-slate-200 dark:bg-slate-800 dark:ring-slate-700",
};

export function Stepper({ stages, projectId, clientId }: { stages: StageRow[]; projectId: string; clientId: string }) {
  return (
    <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
      {stages.map((s, i) => (
        <li key={s.key}>
          <Link
            href={s.href === "client" ? `/clients/${clientId}` : `/p/${projectId}/${s.href}`}
            className="flex h-full items-start gap-2 rounded-md border border-slate-200 bg-white p-2.5 hover:border-brand-200 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-600"
          >
            <span className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px]", COLOR[s.status] ?? COLOR.not_started)} aria-hidden>
              {ICON[s.status] ?? i + 1}
            </span>
            <span className="min-w-0">
              <span className="block text-[12px] leading-tight font-medium">
                {i + 1}. {s.label}
              </span>
              <span className="text-[11px] text-slate-500">
                {humanize(s.status)}
                {s.optional && " · optional"}
              </span>
            </span>
            {s.status === "failed" && <AlertTriangle className="ml-auto h-3.5 w-3.5 text-red-500" />}
          </Link>
        </li>
      ))}
    </ol>
  );
}
