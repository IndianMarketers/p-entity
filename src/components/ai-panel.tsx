"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardPaste, Copy, RefreshCw, Settings2, Sparkles, XCircle } from "lucide-react";
import { Badge, Button, Dialog, Notice, Progress, Select, Textarea, Label, humanize } from "./ui";
import { rpc, copyText, RpcError } from "./rpc";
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
  missing_only: "Only items not done yet",
  full: "Everything (redo all)",
  selected: "Only the rows I ticked",
  regenerate_selected: "Redo the rows I ticked",
};

/**
 * One place to run an AI step.
 * - With an API key: "Generate with AI" runs a background batch job.
 * - Without one: the same button opens copy & paste (prompt -> any AI chat -> paste answer back).
 * Advanced options (which records to process) are tucked behind "Options".
 */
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
  buttonLabel = "Generate with AI",
  resultHint,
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
  buttonLabel?: string;
  /** shown after a pasted answer is saved, e.g. where to find the results */
  resultHint?: string;
}) {
  const { ai, role } = useApp();
  const router = useRouter();
  const { push } = useToast();
  const [mode, setMode] = useState<Mode>(modes[0]);
  const [showOptions, setShowOptions] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [busy, setBusy] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [confirm, setConfirm] = useState<{ records: number; batches: number } | null>(null);
  const prevActive = useRef(false);
  const readOnly = role === "viewer";
  const needsSelection = mode === "selected" || mode === "regenerate_selected";

  // auto-switch to "ticked rows" when the user ticks rows and that mode is allowed
  const selCount = selectedIds?.length ?? 0;
  const allowsSelected = modes.includes("selected");
  const firstMode = modes[0];
  useEffect(() => {
    if (selCount && allowsSelected) setMode("selected");
    if (!selCount) setMode((m) => (m === "selected" || m === "regenerate_selected" ? firstMode : m));
  }, [selCount, allowsSelected, firstMode]);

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

  // "Nothing new to send" is not an error: show it calmly inside the panel with one-click choices.
  const [nothing, setNothing] = useState<{ message: string; waiting: string | null } | null>(null);
  const [runMode, setRunMode] = useState<Mode | null>(null); // one-off override, e.g. "redo all"

  const input = (confirmed = false, modeOverride: Mode | null = runMode) => {
    const m = modeOverride ?? mode;
    const sel = m === "selected" || m === "regenerate_selected";
    return {
      operation,
      clientId: clientId ?? null,
      projectId: projectId ?? null,
      mode: m,
      recordIds: sel ? selectedIds : undefined,
      params,
      confirmed,
    };
  };

  const start = async (confirmed = false, modeOverride: Mode | null = null) => {
    setBusy(true);
    setNothing(null);
    const m = modeOverride ?? runMode;
    try {
      const r = await rpc<{ needsConfirmation: boolean; records: number; batches: number }>("jobs.create", input(confirmed, m));
      if (r.needsConfirmation) {
        setRunMode(m); // keep the chosen mode for the "Start" button in the confirm dialog
        setConfirm({ records: r.records, batches: r.batches });
      } else {
        setConfirm(null);
        setRunMode(null);
        push({ kind: "success", title: `${title}: started`, detail: `${r.records} items. Results appear here automatically.` });
        await load();
      }
    } catch (e) {
      const details = (e as RpcError).details as { reason?: string; waiting?: string | null } | null | undefined;
      if (details?.reason === "nothing_to_process") setNothing({ message: (e as Error).message, waiting: details.waiting ?? null });
      else push({ kind: "error", title: `${title} could not start`, detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const blocked = readOnly ? "Your role is read-only." : disabledReason ?? (needsSelection && !selectedIds?.length ? "Tick some rows in the table first (or change Options)." : "");
  const latest = jobs[0];

  return (
    <div className={compact ? "" : "rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900"}>
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles className="h-4 w-4 shrink-0 text-brand-600" />
        <div className="mr-auto min-w-0">
          <div className="text-[13px] font-semibold">{title}</div>
          {description && <div className="text-xs text-slate-500">{description}</div>}
        </div>
        {ai.configured ? (
          <>
            <Button size="sm" variant="primary" loading={busy} disabled={!!blocked || active} title={blocked || (active ? "Already running" : "")} onClick={() => start(false)}>
              <Sparkles className="h-3.5 w-3.5" /> {active ? "Running…" : buttonLabel}
            </Button>
            <Button size="sm" variant="ghost" disabled={!!blocked} onClick={() => setManualOpen(true)} title="Copy the prompt into another AI chat and paste the answer back">
              <ClipboardPaste className="h-3.5 w-3.5" /> Copy prompt / paste answer
            </Button>
          </>
        ) : (
          <Button size="sm" variant="primary" disabled={!!blocked} title={blocked || "No API key set: copy the prompt into ChatGPT, Claude or Gemini and paste the answer back."} onClick={() => setManualOpen(true)}>
            <Sparkles className="h-3.5 w-3.5" /> {buttonLabel} (copy &amp; paste)
          </Button>
        )}
        {modes.length > 1 && (
          <Button size="sm" variant="ghost" aria-expanded={showOptions} onClick={() => setShowOptions(!showOptions)} title="Choose which items to process">
            <Settings2 className="h-3.5 w-3.5" /> Options
          </Button>
        )}
      </div>
      {showOptions && modes.length > 1 && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md bg-slate-50 px-2.5 py-2 text-xs dark:bg-slate-800/50">
          <span className="text-slate-600 dark:text-slate-300">Process:</span>
          <Select aria-label="Which items to process" value={mode} onChange={(e) => setMode(e.target.value as Mode)} className="h-7 w-auto text-xs">
            {modes.map((m) => (
              <option key={m} value={m}>
                {MODE_LABEL[m]}
                {(m === "selected" || m === "regenerate_selected") && selectedIds ? ` (${selectedIds.length} ticked)` : ""}
              </option>
            ))}
          </Select>
          <span className="text-slate-500">Items you already reviewed or approved are never overwritten.</span>
        </div>
      )}
      {nothing && (
        <div className="mt-2 border-l-[3px] border-brand-400 bg-brand-50 px-3 py-2 text-xs text-slate-800 dark:border-brand-500 dark:bg-brand-950 dark:text-slate-200">
          <p className="leading-relaxed">{nothing.message}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {modes.includes("full") && (
              <Button size="xs" variant="secondary" loading={busy} onClick={() => start(false, "full")} title="Runs again for every item. Results you already approved are never changed.">
                <RefreshCw className="h-3 w-3" /> Redo all anyway
              </Button>
            )}
            <Button size="xs" variant="ghost" onClick={() => setNothing(null)}>
              OK
            </Button>
            {modes.includes("full") && <span className="text-[11px] text-slate-500">Redo keeps everything you already approved.</span>}
          </div>
        </div>
      )}
      {blocked && !readOnly && <p className="mt-1.5 text-[11px] text-slate-500">{blocked}</p>}
      {!blocked && needsSelection && selCount > 0 && <p className="mt-1.5 text-[11px] text-brand-700 dark:text-brand-100">Will use the {selCount} row(s) you ticked in the table. Untick them to process everything not done yet.</p>}
      {latest && (
        <div className="mt-2.5 space-y-2">
          <JobRow job={latest} onChange={load} />
          {jobs.length > 1 && (
            <button className="text-[11px] text-slate-500 underline" onClick={() => setShowHistory(!showHistory)}>
              {showHistory ? "Hide earlier runs" : `Show earlier runs (${jobs.length - 1})`}
            </button>
          )}
          {showHistory && jobs.slice(1).map((j) => <JobRow key={j.id} job={j} onChange={load} />)}
        </div>
      )}
      <Dialog
        open={!!confirm}
        onClose={() => (setConfirm(null), setRunMode(null))}
        title="This is a large job"
        footer={
          <>
            <Button onClick={() => (setConfirm(null), setRunMode(null))}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={() => start(true)}>
              Start
            </Button>
          </>
        }
      >
        <p className="text-sm">
          <b>{confirm?.records}</b> items will be sent to <b>{ai.provider}</b> in <b>{confirm?.batches}</b> batches. Your AI provider bills this usage. Items that were already processed with the same input are reused for free.
        </p>
      </Dialog>
      {manualOpen && <ManualImportDialog onClose={() => setManualOpen(false)} input={input(true)} title={title} resultHint={resultHint} />}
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
          {activeJob ? `${job.processedRecords} of ${job.totalRecords} done` : `${job.successfulRecords} saved${job.failedRecords ? `, ${job.failedRecords} not saved` : ""}`}
        </span>
        <span className="text-slate-400">
          {job.provider === "manual_import" ? "pasted result" : job.provider} · {new Date(job.createdAt).toLocaleString()}
        </span>
        <div className="ml-auto flex gap-1">
          {job.errorLog.length > 0 && (
            <Button size="xs" variant="ghost" onClick={() => setShowLog(!showLog)}>
              {showLog ? "Hide details" : "Details"}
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
              <XCircle className="h-3 w-3" /> Stop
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
              <RefreshCw className="h-3 w-3" /> Try again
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

function ManualImportDialog({ onClose, input: baseInput, title, resultHint }: { onClose: () => void; input: Record<string, unknown>; title: string; resultHint?: string }) {
  const router = useRouter();
  const { push } = useToast();
  const [prompt, setPrompt] = useState<{ system: string; user: string; recordIds: string[]; params: Record<string, unknown>; remaining: number; version: string; title: string } | null>(null);
  const [error, setError] = useState("");
  const [nothingLeft, setNothingLeft] = useState(false);
  const [modeOverride, setModeOverride] = useState<Mode | null>(null);
  const [response, setResponse] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [separate, setSeparate] = useState(false);
  const [result, setResult] = useState<{ ok: number; failed: number; messages: string[] } | null>(null);
  // batches already saved in this dialog - skipped so "Next batch" always moves on
  const doneIds = useRef<string[]>([]);
  const input = modeOverride ? { ...baseInput, mode: modeOverride, recordIds: undefined } : baseInput;

  const loadPrompt = useCallback(async (mode: Mode | null) => {
    setError("");
    setNothingLeft(false);
    setPrompt(null);
    setCopied(false);
    try {
      const inp = mode ? { ...baseInput, mode, recordIds: undefined } : baseInput;
      setPrompt(await rpc("ai.manualPrompt", { ...inp, skipRecordIds: doneIds.current }));
    } catch (e) {
      setError((e as Error).message);
      setNothingLeft((e as RpcError).details !== undefined && ((e as RpcError).details as { reason?: string } | null)?.reason === "nothing_to_process");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    loadPrompt(null);
  }, [loadPrompt]);

  const combined = prompt ? `${prompt.system}\n\n---\n\n${prompt.user}` : "";

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={title}
      description="No API key needed: use any AI chat you already have (ChatGPT, Claude, Gemini)."
      footer={
        <>
          <Button onClick={onClose}>{result ? "Done" : "Cancel"}</Button>
          {result && prompt && prompt.remaining > 0 && (
            <Button
              variant="primary"
              onClick={() => {
                setResult(null);
                setResponse("");
                loadPrompt(modeOverride);
              }}
            >
              Next batch ({prompt.remaining} items left)
            </Button>
          )}
          {!result && (
            <Button
              variant="primary"
              loading={busy}
              disabled={!prompt || !response.trim()}
              onClick={async () => {
                if (!prompt) return;
                setBusy(true);
                try {
                  const r = await rpc<{ ok: number; failed: number; messages: string[] }>("ai.manualApply", { ...input, recordIds: prompt.recordIds, params: prompt.params, responseText: response });
                  doneIds.current = [...doneIds.current, ...prompt.recordIds];
                  setResult(r);
                  push({ kind: r.failed ? "info" : "success", title: `Saved ${r.ok} item(s)${r.failed ? `, ${r.failed} skipped` : ""}` });
                  router.refresh();
                } catch (e) {
                  push({ kind: "error", title: "That answer could not be used", detail: (e as Error).message });
                } finally {
                  setBusy(false);
                }
              }}
            >
              Save result
            </Button>
          )}
        </>
      }
    >
      {error && (nothingLeft ? <Notice tone="info">{error}</Notice> : <Notice tone="error">{error}</Notice>)}
      {nothingLeft && (
        <div className="mt-3 flex items-center gap-2">
          <Button
            variant="primary"
            onClick={() => {
              setModeOverride("full");
              loadPrompt("full");
            }}
          >
            Redo all anyway
          </Button>
          <span className="text-xs text-slate-500">Results you already approved are never changed.</span>
        </div>
      )}
      {!prompt && !error && <p className="text-sm text-slate-500">Preparing…</p>}
      {prompt && !result && (
        <div className="space-y-4">
          <div>
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-700 text-[11px] font-semibold text-white">1</span>
              <span className="text-sm font-medium">Copy this and paste it into a new ChatGPT / Claude / Gemini chat</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                onClick={async () => {
                  const ok = await copyText(combined);
                  setCopied(ok);
                  push({ kind: ok ? "success" : "error", title: ok ? "Copied - now paste it into the AI chat" : "Copy failed - select the text below and copy it manually" });
                }}
              >
                <Copy className="h-3.5 w-3.5" /> {copied ? "Copied ✓" : "Copy prompt"}
              </Button>
              {(prompt.recordIds.length > 1 || prompt.remaining > 0) && (
                <span className="text-xs text-slate-500">
                  {prompt.recordIds.length} item(s) in this batch{prompt.remaining > 0 ? `, ${prompt.remaining} more after this` : ""}.
                </span>
              )}
              <button className="ml-auto text-xs text-slate-500 underline" onClick={() => setSeparate(!separate)}>
                {separate ? "Show as one block" : "Show instruction and data separately"}
              </button>
            </div>
            {separate ? (
              <div className="mt-2 grid gap-2 md:grid-cols-2">
                <div>
                  <Label>Instruction (use as system prompt if your tool supports it)</Label>
                  <Textarea readOnly value={prompt.system} className="h-40 font-mono text-[11px]" />
                </div>
                <div>
                  <Label>Data</Label>
                  <Textarea readOnly value={prompt.user} className="h-40 font-mono text-[11px]" />
                </div>
              </div>
            ) : (
              <Textarea readOnly value={combined} className="mt-2 h-32 font-mono text-[11px]" onFocus={(e) => e.currentTarget.select()} />
            )}
          </div>
          <div>
            <div className="mb-1.5 flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-700 text-[11px] font-semibold text-white">2</span>
              <span className="text-sm font-medium">Paste the AI&apos;s full answer here</span>
            </div>
            <Textarea value={response} onChange={(e) => setResponse(e.target.value)} className="h-40 font-mono text-[11px]" placeholder="Paste the whole reply - extra text around the JSON is fine." />
          </div>
          <div className="flex items-center gap-2 text-sm">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-700 text-[11px] font-semibold text-white">3</span>
            Click <b>Save result</b>. The app checks the answer before saving and labels it as a pasted result.
          </div>
        </div>
      )}
      {result && (
        <div className="space-y-2">
          {result.ok === 0 && result.failed === 0 ? (
            <Notice tone="info">The answer was read correctly, but it had nothing to add (for example, the AI found no duplicates).</Notice>
          ) : (
            <Notice tone={result.failed ? "warn" : "ok"}>
              Saved {result.ok} item(s){result.failed ? `; ${result.failed} could not be used (details below)` : ""}.{resultHint && result.ok > 0 ? ` ${resultHint}` : ""}
            </Notice>
          )}
          {result.messages.length > 0 && (
            <ul className="max-h-40 overflow-y-auto text-xs text-slate-600 dark:text-slate-300">
              {result.messages.map((m, i) => (
                <li key={i}>• {m}</li>
              ))}
            </ul>
          )}
          {prompt && prompt.remaining > 0 && <p className="text-xs text-slate-500">Click “Next batch” to continue with the remaining items.</p>}
        </div>
      )}
    </Dialog>
  );
}

export function ModeHint({ mode }: { mode: string }) {
  return <span className="text-[11px] text-slate-500">{humanize(mode)}</span>;
}
