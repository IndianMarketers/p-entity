"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bot, ClipboardPaste, Copy, RefreshCw, XCircle } from "lucide-react";
import { Badge, Button, Dialog, Notice, Progress, Select, Textarea, Label, humanize } from "./ui";
import { rpc, copyText } from "./rpc";
import { useToast } from "./ui/toast";
import { useApp } from "./app-shell";

type Mode = "missing_only" | "full" | "selected" | "regenerate_selected";
interface Job {
  id: string;
  operation: string;
  status: string;
  mode: string;
  totalRecords: number;
  processedRecords: number;
  successfulRecords: number;
  failedRecords: number;
  provider: string;
  model: string;
  createdAt: string;
  errorLog: Array<{ at: string; batch?: number; message: string }>;
}

const MODE_LABEL: Record<Mode, string> = {
  missing_only: "Process missing records only",
  full: "Full generation (all eligible records)",
  selected: "Process selected records",
  regenerate_selected: "Regenerate selected records",
};

export function AiPanel({
  operation,
  title,
  description,
  clientId,
  projectId,
  params,
  selectedIds,
  modes = ["missing_only", "full"],
  disabledReason,
  compact,
}: {
  operation: string;
  title: string;
  description?: string;
  clientId?: string | null;
  projectId?: string | null;
  params?: Record<string, unknown>;
  selectedIds?: string[];
  modes?: Mode[];
  disabledReason?: string;
  compact?: boolean;
}) {
  const { ai, role } = useApp();
  const router = useRouter();
  const { push } = useToast();
  const [mode, setMode] = useState<Mode>(modes[0]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [busy, setBusy] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [confirm, setConfirm] = useState<{ records: number; batches: number } | null>(null);
  const prevActive = useRef(false);
  const readOnly = role === "viewer";
  const needsSelection = mode === "selected" || mode === "regenerate_selected";

  const load = useCallback(async () => {
    try {
      const list = await rpc<Job[]>("jobs.list", { projectId: projectId ?? undefined, clientId: projectId ? undefined : clientId ?? undefined });
      setJobs(list.filter((j) => j.operation === operation).slice(0, 5));
    } catch {
      /* ignore polling errors */
    }
  }, [operation, projectId, clientId]);

  useEffect(() => {
    load();
  }, [load]);
  const active = jobs.some((j) => j.status === "queued" || j.status === "processing");
  useEffect(() => {
    if (!active) {
      if (prevActive.current) router.refresh();
      prevActive.current = false;
      return;
    }
    prevActive.current = true;
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [active, load, router]);

  const input = (confirmed = false) => ({
    operation,
    clientId: clientId ?? null,
    projectId: projectId ?? null,
    mode,
    recordIds: needsSelection ? selectedIds : undefined,
    params,
    confirmed,
  });

  const start = async (confirmed = false) => {
    setBusy(true);
    try {
      const r = await rpc<{ needsConfirmation: boolean; records: number; batches: number }>("jobs.create", input(confirmed));
      if (r.needsConfirmation) setConfirm({ records: r.records, batches: r.batches });
      else {
        setConfirm(null);
        push({ kind: "success", title: `${title}: job queued`, detail: `${r.records} records in ${r.batches} batch(es).` });
        await load();
      }
    } catch (e) {
      push({ kind: "error", title: `${title} could not start`, detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const blocked = disabledReason || readOnly ? disabledReason ?? "Read-only role." : needsSelection && !selectedIds?.length ? "Select records in the table first." : "";

  return (
    <div className={compact ? "" : "rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900"}>
      <div className="flex flex-wrap items-center gap-2">
        <Bot className="h-4 w-4 text-brand-600" />
        <div className="mr-auto min-w-0">
          <div className="text-[13px] font-semibold">{title}</div>
          {description && <div className="text-xs text-slate-500">{description}</div>}
        </div>
        {modes.length > 1 && (
          <Select aria-label="Processing mode" value={mode} onChange={(e) => setMode(e.target.value as Mode)} className="h-7 w-auto text-xs">
            {modes.map((m) => (
              <option key={m} value={m}>
                {MODE_LABEL[m]}
                {(m === "selected" || m === "regenerate_selected") && selectedIds ? ` (${selectedIds.length})` : ""}
              </option>
            ))}
          </Select>
        )}
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          disabled={!ai.configured || !!blocked || active}
          title={!ai.configured ? `No AI provider configured${ai.missing.length ? ` (missing ${ai.missing.join(", ")})` : ""}. Use Manual AI import or configure a provider in Settings.` : blocked || (active ? "A job is already running" : "")}
          onClick={() => start(false)}
        >
          Run with AI
        </Button>
        <Button size="sm" variant="outline" disabled={!!blocked} title={blocked || "Copy a structured prompt into any AI tool you have access to, then paste the JSON response back."} onClick={() => setManualOpen(true)}>
          <ClipboardPaste className="h-3.5 w-3.5" /> Manual AI import
        </Button>
      </div>
      {!ai.configured && !compact && <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">AI provider not configured - &quot;Run with AI&quot; is unavailable. Manual structured import works without an API key; imported results are labelled as manual imports.</p>}
      {blocked && ai.configured && <p className="mt-2 text-[11px] text-slate-500">{blocked}</p>}
      {jobs.length > 0 && (
        <div className="mt-3 space-y-2">
          {jobs.slice(0, compact ? 1 : 3).map((j) => (
            <JobRow key={j.id} job={j} onChange={load} />
          ))}
        </div>
      )}
      <Dialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title="Confirm large AI job"
        footer={
          <>
            <Button onClick={() => setConfirm(null)}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={() => start(true)}>
              Start job
            </Button>
          </>
        }
      >
        <p className="text-sm">
          This will send <b>{confirm?.records}</b> records in <b>{confirm?.batches}</b> batches to <b>{ai.provider}</b> ({ai.model}). Provider usage is billed by your provider account; no cost estimate is shown because pricing is not
          configured. Records with existing valid outputs are reused from cache.
        </p>
      </Dialog>
      {manualOpen && <ManualImportDialog onClose={() => setManualOpen(false)} input={input(true)} title={title} />}
    </div>
  );
}

function JobRow({ job, onChange }: { job: Job; onChange: () => void }) {
  const { push } = useToast();
  const [showLog, setShowLog] = useState(false);
  const pct = job.totalRecords ? (job.processedRecords / job.totalRecords) * 100 : 0;
  const activeJob = job.status === "queued" || job.status === "processing";
  return (
    <div className="rounded-md border border-slate-100 bg-slate-50 px-2.5 py-2 text-xs dark:border-slate-800 dark:bg-slate-800/40">
      <div className="flex flex-wrap items-center gap-2">
        <Badge status={job.status} />
        <span className="text-slate-600 dark:text-slate-300">
          {job.processedRecords}/{job.totalRecords} processed · {job.successfulRecords} ok · {job.failedRecords} failed
        </span>
        <span className="text-slate-400">
          {job.provider === "manual_import" ? "manual import" : `${job.provider} ${job.model}`} · {new Date(job.createdAt).toLocaleString()}
        </span>
        <div className="ml-auto flex gap-1">
          {job.errorLog.length > 0 && (
            <Button size="xs" variant="ghost" onClick={() => setShowLog(!showLog)}>
              {showLog ? "Hide log" : `Log (${job.errorLog.length})`}
            </Button>
          )}
          {activeJob && (
            <Button
              size="xs"
              variant="ghost"
              onClick={async () => {
                await rpc("jobs.cancel", { jobId: job.id }).catch((e) => push({ kind: "error", title: "Cancel failed", detail: e.message }));
                onChange();
              }}
            >
              <XCircle className="h-3 w-3" /> Cancel
            </Button>
          )}
          {["failed", "partially_completed", "cancelled"].includes(job.status) && job.provider !== "manual_import" && (
            <Button
              size="xs"
              variant="ghost"
              onClick={async () => {
                await rpc("jobs.retry", { jobId: job.id }).catch((e) => push({ kind: "error", title: "Retry failed", detail: e.message }));
                onChange();
              }}
            >
              <RefreshCw className="h-3 w-3" /> Retry failed / resume
            </Button>
          )}
        </div>
      </div>
      {activeJob && (
        <div className="mt-1.5">
          <Progress value={pct} />
        </div>
      )}
      {showLog && (
        <ul className="mt-2 max-h-40 space-y-0.5 overflow-y-auto font-mono text-[11px] text-slate-600 dark:text-slate-400">
          {job.errorLog.map((l, i) => (
            <li key={i}>
              {l.batch !== undefined ? `[batch ${l.batch}] ` : ""}
              {l.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ManualImportDialog({ onClose, input, title }: { onClose: () => void; input: Record<string, unknown>; title: string }) {
  const router = useRouter();
  const { push } = useToast();
  const [prompt, setPrompt] = useState<{ system: string; user: string; recordIds: string[]; params: Record<string, unknown>; remaining: number; version: string; title: string } | null>(null);
  const [error, setError] = useState("");
  const [response, setResponse] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: number; failed: number; messages: string[] } | null>(null);

  const loadPrompt = useCallback(async () => {
    setError("");
    setPrompt(null);
    try {
      setPrompt(await rpc("ai.manualPrompt", input));
    } catch (e) {
      setError((e as Error).message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    loadPrompt();
  }, [loadPrompt]);

  return (
    <Dialog
      open
      wide="xl"
      onClose={onClose}
      title={`Manual AI import - ${title}`}
      description="Copy the system instruction and the input into an AI tool your team is licensed to use, then paste the JSON reply. The response is validated against the same schema and ID checks as live AI jobs and is stored as a manual import (not as an AI-generated result of this application)."
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          {result && prompt && prompt.remaining > 0 && (
            <Button
              onClick={() => {
                setResult(null);
                setResponse("");
                loadPrompt();
              }}
            >
              Next batch ({prompt.remaining} remaining)
            </Button>
          )}
          <Button
            variant="primary"
            loading={busy}
            disabled={!prompt || !response.trim() || !!result}
            onClick={async () => {
              if (!prompt) return;
              setBusy(true);
              try {
                const r = await rpc<{ ok: number; failed: number; messages: string[] }>("ai.manualApply", { ...input, recordIds: prompt.recordIds, params: prompt.params, responseText: response });
                setResult(r);
                push({ kind: r.failed ? "info" : "success", title: `Imported: ${r.ok} applied, ${r.failed} failed` });
                router.refresh();
              } catch (e) {
                push({ kind: "error", title: "Import rejected", detail: (e as Error).message });
              } finally {
                setBusy(false);
              }
            }}
          >
            Validate and apply
          </Button>
        </>
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      {!prompt && !error && <p className="text-sm text-slate-500">Preparing structured prompt...</p>}
      {prompt && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <Label>1. System instruction (prompt template v{prompt.version})</Label>
                <Button size="xs" onClick={async () => push({ kind: (await copyText(prompt.system)) ? "success" : "error", title: "Copied system instruction" })}>
                  <Copy className="h-3 w-3" /> Copy
                </Button>
              </div>
              <Textarea readOnly value={prompt.system} className="h-40 font-mono text-[11px]" />
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between">
                <Label>2. Input ({prompt.recordIds.length} records in this batch)</Label>
                <Button size="xs" onClick={async () => push({ kind: (await copyText(prompt.user)) ? "success" : "error", title: "Copied input" })}>
                  <Copy className="h-3 w-3" /> Copy
                </Button>
              </div>
              <Textarea readOnly value={prompt.user} className="h-56 font-mono text-[11px]" />
            </div>
          </div>
          <div>
            <Label>3. Paste the JSON response</Label>
            <Textarea value={response} onChange={(e) => setResponse(e.target.value)} className="h-[420px] font-mono text-[11px]" placeholder='{"results": [...]}' />
            {result && (
              <div className="mt-2 space-y-1">
                <Notice tone={result.failed ? "warn" : "ok"}>
                  Applied {result.ok}, failed {result.failed}.
                </Notice>
                {result.messages.length > 0 && (
                  <ul className="max-h-32 overflow-y-auto text-[11px] text-slate-600">
                    {result.messages.map((m, i) => (
                      <li key={i}>• {m}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

export function ModeHint({ mode }: { mode: string }) {
  return <span className="text-[11px] text-slate-500">{humanize(mode)}</span>;
}
