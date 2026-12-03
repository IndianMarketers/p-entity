"use client";
import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2, Upload } from "lucide-react";
import { Badge, Button, Card, ConfirmDialog, Input, Notice, PageHeader, Select, Textarea, cn } from "@/components/ui";
import { ImportWizard } from "@/components/import-wizard";
import { AiPanel } from "@/components/ai-panel";
import { useAction } from "@/components/rpc";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Var = { id?: string; code: string; name: string; weight: string | number; definition: string; inclusionCriteria: string; exclusionCriteria: string; examples: string; weightReason: string };

export function VariablesView({ client, state, profileApproved, templates }: { client: { id: string; name: string }; state: any; profileApproved: boolean; templates: any[] }) {
  const { run, busy } = useAction();
  const [imp, setImp] = useState(false);
  const [tpl, setTpl] = useState(templates[0]?.key ?? "");
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const draft = state.versions.find((v: any) => v.status === "draft");
  const approved = state.versions.find((v: any) => v.status === "approved");
  const [viewId, setViewId] = useState<string>(draft?.id ?? approved?.id ?? "");
  useEffect(() => setViewId(draft?.id ?? approved?.id ?? ""), [draft?.id, approved?.id]);
  const view = state.versions.find((v: any) => v.id === viewId);
  const cid = client.id;

  return (
    <>
      <PageHeader
        eyebrow={`${client.name} · decision framework`}
        title="Decision Variables"
        description="Customer decision factors with fixed percentage weights totalling exactly 100%. Driven by the customer's decision process, not SEO keywords. Approved versions are fixed; changing weights creates a new version."
        actions={
          <>
            <Button onClick={() => setImp(true)} disabled={!!draft}>
              <Upload className="h-3.5 w-3.5" /> Import framework
            </Button>
            {!draft && (
              <Button onClick={() => run("framework.createDraft", { clientId: cid, fromVersionId: approved?.id }, { success: "Draft version created" })}>
                <Plus className="h-3.5 w-3.5" /> {approved ? "New version from approved" : "Blank draft"}
              </Button>
            )}
          </>
        }
      />
      <div className="mb-4 grid gap-3 lg:grid-cols-2">
        <AiPanel
          operation="decision_variables"
          title="Decision Variable Generation"
          description="Proposes 8-12 non-overlapping variables with weights. Creates a draft; you edit and approve."
          clientId={cid}
          modes={["full"]}
          disabledReason={!profileApproved ? "Approve the client's Business Context Profile first." : draft ? "A draft already exists - edit or delete it first." : undefined}
        />
        <Card title="Load a stored framework template" description="Templates are configurable data. Loading creates a draft that still needs approval.">
          <div className="flex gap-2">
            <Select value={tpl} onChange={(e) => setTpl(e.target.value)} className="flex-1">
              {templates.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.name} ({t.status === "illustrative" ? "illustrative" : "reference"})
                </option>
              ))}
            </Select>
            <Button disabled={!!draft} onClick={() => run("framework.loadTemplate", { clientId: cid, key: tpl }, { success: "Template loaded as draft" })}>
              Load
            </Button>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">{templates.find((t) => t.key === tpl)?.note}</p>
        </Card>
      </div>
      {state.versions.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium">Versions:</span>
          {state.versions.map((v: any) => (
            <button key={v.id} onClick={() => setViewId(v.id)} className={cn("flex items-center gap-1 rounded border px-2 py-1", v.id === viewId ? "border-brand-500 bg-brand-50 dark:bg-slate-800" : "border-slate-200 dark:border-slate-700")}>
              v{v.version} <Badge status={v.status} />
            </button>
          ))}
        </div>
      )}
      {!view ? (
        <Notice tone="info">No framework yet. Generate with AI, load a template, import an Excel framework, or create a blank draft.</Notice>
      ) : view.status === "draft" ? (
        <DraftEditor
          key={view.id}
          clientId={cid}
          version={view}
          onApprove={() => setConfirmApprove(true)}
          onDelete={() => setConfirmDelete(true)}
          busy={busy}
          run={run}
        />
      ) : (
        <Card
          title={`Version ${view.version} · ${view.status}`}
          description={`${view.notes || ""} ${view.approvedAt ? `Approved ${new Date(view.approvedAt).toLocaleString()}` : ""}`}
        >
          <VarTable vars={view.variables} />
          <div className="mt-2 text-right text-xs font-semibold">Total: {view.validation.total}%</div>
        </Card>
      )}
      <ConfirmDialog
        open={confirmApprove}
        onClose={() => setConfirmApprove(false)}
        title="Approve decision framework?"
        message="Weights become fixed for this version. Previous approved scores stay attached to their version; you can then explicitly carry mappings over and recalculate on the Entity Weighting page."
        confirmLabel="Approve"
        onConfirm={async () => void (await run("framework.approve", { clientId: cid, versionId: draft.id }, { success: "Framework approved" }))}
      />
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        destructive
        title="Delete this draft version?"
        message="Only the unapproved draft is deleted. Approved versions are kept."
        confirmLabel="Delete draft"
        onConfirm={async () => void (await run("framework.deleteDraft", { clientId: cid, versionId: draft.id }, { success: "Draft deleted" }))}
      />
      <ImportWizard open={imp} onClose={() => setImp(false)} kind="variables" action="framework.import" scope={{ clientId: cid }} allowApprove />
    </>
  );
}

function VarTable({ vars }: { vars: any[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[13px]">
        <thead className="text-[11px] text-slate-500 uppercase">
          <tr>
            <th className="py-1 pr-2">ID</th>
            <th className="pr-2">Variable</th>
            <th className="pr-2 text-right">Weight</th>
            <th className="pr-2">Definition</th>
            <th className="pr-2">Inclusion</th>
            <th className="pr-2">Exclusion</th>
            <th className="pr-2">Examples</th>
            <th>Reason for weight</th>
          </tr>
        </thead>
        <tbody>
          {vars.map((v) => (
            <tr key={v.id} className="border-t border-slate-100 align-top dark:border-slate-800">
              <td className="py-1.5 pr-2 font-medium">{v.code}</td>
              <td className="pr-2 font-medium">{v.name}</td>
              <td className="pr-2 text-right tabular-nums">{Number(v.weight)}%</td>
              <td className="pr-2 text-xs">{v.definition}</td>
              <td className="pr-2 text-xs">{v.inclusionCriteria}</td>
              <td className="pr-2 text-xs">{v.exclusionCriteria}</td>
              <td className="pr-2 text-xs">{v.examples}</td>
              <td className="text-xs">{v.weightReason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DraftEditor({ clientId, version, onApprove, onDelete, run, busy }: { clientId: string; version: any; onApprove: () => void; onDelete: () => void; run: any; busy: string | null }) {
  const [rows, setRows] = useState<Var[]>(version.variables);
  useEffect(() => setRows(version.variables), [version.variables]);
  const total = useMemo(() => Math.round(rows.reduce((a, r) => a + (Number(r.weight) || 0) * 100, 0)) / 100, [rows]);
  const dirty = JSON.stringify(rows) !== JSON.stringify(version.variables);
  const set = (i: number, k: keyof Var, v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const ok = Math.abs(total - 100) < 0.001;
  return (
    <Card
      title={`Draft version ${version.version}`}
      description={version.notes}
      actions={
        <>
          <span className={cn("rounded-md px-2 py-1 text-sm font-semibold tabular-nums", ok ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950" : "bg-red-50 text-red-700 dark:bg-red-950")} aria-live="polite">
            Total: {total}%
          </span>
          <Button size="sm" onClick={() => setRows([...rows, { code: `V${rows.length + 1}`, name: "", weight: 0, definition: "", inclusionCriteria: "", exclusionCriteria: "", examples: "", weightReason: "" }])}>
            <Plus className="h-3.5 w-3.5" /> Variable
          </Button>
          <Button size="sm" variant="primary" disabled={!dirty} loading={busy === "framework.upsertVariable"} onClick={() => saveOnly(rows, version, clientId, run)}>
            Save changes
          </Button>
          <Button size="sm" disabled={dirty} title="Proportionally rescale weights to total exactly 100% (explicit action only)" onClick={() => run("framework.normalise", { clientId, versionId: version.id }, { success: "Weights normalised to 100%" })}>
            Normalise to 100%
          </Button>
          <Button size="sm" variant="success" disabled={!ok || dirty || rows.length === 0} title={!ok ? "Weights must total exactly 100%" : dirty ? "Save changes first" : undefined} onClick={onApprove}>
            Approve framework
          </Button>
          <Button size="sm" variant="ghost" onClick={onDelete}>
            Delete draft
          </Button>
        </>
      }
    >
      {version.validation.errors.length > 0 && !dirty && (
        <div className="mb-3">
          <Notice tone="warn">{version.validation.errors.join(" ")}</Notice>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-[13px]">
          <thead className="text-[11px] text-slate-500 uppercase">
            <tr>
              <th className="py-1 pr-1">ID</th>
              <th className="pr-1">Variable name</th>
              <th className="pr-1">Weight %</th>
              <th className="pr-1">Definition</th>
              <th className="pr-1">Inclusion criteria</th>
              <th className="pr-1">Exclusion criteria</th>
              <th className="pr-1">Examples</th>
              <th className="pr-1">Reason for weight</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id ?? `new-${i}`} className="border-t border-slate-100 align-top dark:border-slate-800">
                <td className="py-1 pr-1">
                  <Input aria-label="Variable ID" value={r.code} onChange={(e) => set(i, "code", e.target.value)} className="w-14" />
                </td>
                <td className="pr-1">
                  <Input aria-label="Variable name" value={r.name} onChange={(e) => set(i, "name", e.target.value)} className="min-w-[160px]" />
                </td>
                <td className="pr-1">
                  <Input aria-label="Weight percent" type="number" step="0.01" min="0" max="100" value={String(Number(r.weight))} onChange={(e) => set(i, "weight", e.target.value)} className="w-20 text-right" />
                </td>
                {(["definition", "inclusionCriteria", "exclusionCriteria", "examples", "weightReason"] as const).map((k) => (
                  <td key={k} className="pr-1">
                    <Textarea aria-label={k} value={r[k] ?? ""} onChange={(e) => set(i, k, e.target.value)} className="min-h-[52px] min-w-[170px] text-xs" />
                  </td>
                ))}
                <td>
                  {r.id && (
                    <Button size="xs" variant="ghost" aria-label="Delete variable" onClick={() => run("framework.deleteVariable", { clientId, versionId: version.id, variableId: r.id }, { success: "Variable removed" })}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">User-entered weights are never redistributed automatically. Use &quot;Normalise to 100%&quot; only if you want proportional rescaling.</p>
    </Card>
  );
}

async function saveOnly(rows: Var[], version: any, clientId: string, run: any) {
  const changed = rows.filter((r) => !r.id || JSON.stringify(version.variables.find((v: any) => v.id === r.id)) !== JSON.stringify(r));
  for (let i = 0; i < changed.length; i++) {
    const last = i === changed.length - 1;
    await run("framework.upsertVariable", { clientId, versionId: version.id, variable: { ...changed[i], weight: Number(changed[i].weight) } }, { refresh: last, success: last ? "Saved" : undefined });
  }
}
