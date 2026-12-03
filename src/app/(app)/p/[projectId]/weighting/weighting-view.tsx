"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Info, Pencil } from "lucide-react";
import { Badge, Button, Card, Dialog, Input, Notice, PageHeader, Select, Stat, Textarea, cn, humanize } from "@/components/ui";
import { DataTable, type Column } from "@/components/data-table";
import { AiPanel } from "@/components/ai-panel";
import { ImportWizard } from "@/components/import-wizard";
import { VBar } from "@/components/charts";
import { useAction } from "@/components/rpc";
import { calculateEntityWeight, assignPriorityBand, coverageDistribution, type MappingValue } from "@/lib/calc/weighting";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = any;

const NEXT: Record<MappingValue, MappingValue> = { unreviewed: "yes", yes: "no", no: "unreviewed" };

export function WeightingView({ projectId, client, matrix, versions }: { projectId: string; client: any; matrix: any; versions: any[] }) {
  const { run, busy } = useAction();
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>(matrix?.rows ?? []);
  useEffect(() => setRows(matrix?.rows ?? []), [matrix]);
  const [selected, setSelected] = useState<string[]>([]);
  const [editRow, setEditRow] = useState<Row | null>(null);
  const [imp, setImp] = useState(false);
  const [bands, setBands] = useState<Array<{ label: string; minPct: number }>>(matrix?.bands?.length ? matrix.bands.map((b: any) => ({ label: b.label, minPct: b.minPct })) : []);
  const [bulkVar, setBulkVar] = useState("");

  if (!matrix)
    return (
      <>
        <PageHeader title="Entity Weighting" />
        <Notice tone="warn">
          No approved decision framework. Approve one on the <Link className="underline" href={`/p/${projectId}/variables`}>Decision Variables</Link> page first (weights must total exactly 100%).
        </Notice>
      </>
    );

  const vars = matrix.version.variables as Array<{ id: string; code: string; name: string; weight: string }>;
  const readOnly = matrix.version.status !== "approved";
  const vdefs = vars.map((v) => ({ id: v.id, code: v.code, weight: Number(v.weight) }));
  const recompute = (r: Row) => {
    const res = calculateEntityWeight(vdefs, Object.fromEntries(vars.map((v) => [v.id, r.mappings[v.id].value])));
    return { ...r, result: { ...r.result, variableCount: res.variableCount, variableCoverage: res.variableCoverage, weightedCoverage: res.weightedCoverage, isComplete: res.isComplete, status: "preliminary" } };
  };

  const toggle = async (r: Row, v: { id: string }) => {
    if (readOnly) return;
    const value = NEXT[r.mappings[v.id].value as MappingValue];
    setRows((rs) => rs.map((x) => (x.entity.id === r.entity.id ? recompute({ ...x, mappings: { ...x.mappings, [v.id]: { ...x.mappings[v.id], value, userReviewed: value !== "unreviewed", source: "manual" } } }) : x)));
    await run("weighting.set", { clientId: client.id, versionId: matrix.version.id, changes: [{ entityId: r.entity.id, variableId: v.id, value }] }, { silent: false }).catch(() => router.refresh());
  };

  const complete = rows.filter((r) => r.result.isComplete);
  const dist = coverageDistribution(complete.map((r) => r.result.weightedCoverage), 10);
  const unconfirmed = rows.filter((r) => vars.some((v) => r.mappings[v.id].value !== "unreviewed" && !r.mappings[v.id].userReviewed)).length;

  const columns: Column<Row>[] = [
    { key: "code", header: "ID", value: (r) => r.entity.code, width: 56 },
    { key: "family", header: "Family", value: (r) => r.entity.familyName, filter: true, hidden: false },
    { key: "name", header: "Entity", value: (r) => r.entity.name, width: 150, cell: (r) => <span className="font-medium">{r.entity.name}</span> },
    { key: "attributes", header: "Attributes", value: (r) => r.attributes.join("; "), hidden: true },
    ...vars.map<Column<Row>>((v) => ({
      key: v.id,
      header: `${v.code} (${Number(v.weight)}%)`,
      value: (r) => r.mappings[v.id].value,
      noSearch: true,
      cell: (r) => {
        const m = r.mappings[v.id];
        return (
          <button
            type="button"
            disabled={readOnly}
            onClick={() => toggle(r, v)}
            title={`${v.name}: ${humanize(m.value)}${m.reason ? ` - ${m.reason}` : ""}${m.value !== "unreviewed" && !m.userReviewed ? " (AI suggestion, not yet confirmed)" : ""}. Click to cycle Yes → No → Unreviewed.`}
            aria-label={`${r.entity.name} ${v.code}: ${m.value}`}
            className={cn(
              "flex h-6 w-11 items-center justify-center rounded text-[11px] font-semibold ring-1 ring-inset",
              m.value === "yes" && "bg-emerald-600 text-white ring-emerald-600",
              m.value === "no" && "bg-slate-100 text-slate-500 ring-slate-200 dark:bg-slate-800 dark:ring-slate-700",
              m.value === "unreviewed" && "bg-white text-amber-600 ring-amber-300 ring-dashed dark:bg-slate-900",
              m.value !== "unreviewed" && !m.userReviewed && "outline-2 outline-offset-1 outline-violet-400 outline-dashed",
            )}
          >
            {m.value === "yes" ? "Yes" : m.value === "no" ? "No" : "?"}
          </button>
        );
      },
    })),
    { key: "applicable", header: "Applicable variables", value: (r) => vars.filter((v) => r.mappings[v.id].value === "yes").map((v) => v.code).join(", "), hidden: true },
    { key: "count", header: "Var. count", value: (r) => r.result.variableCount, cell: (r) => <span className="tabular-nums">{r.result.variableCount}</span> },
    { key: "cov", header: "Var. coverage", value: (r) => r.result.variableCoverage, cell: (r) => <span className="tabular-nums">{r.result.variableCoverage.toFixed(0)}%</span> },
    {
      key: "wdc",
      header: "Weighted decision coverage",
      value: (r) => r.result.weightedCoverage,
      cell: (r) => (
        <span className={cn("font-semibold tabular-nums", !r.result.isComplete && "text-slate-400")} title={r.result.isComplete ? "All variables reviewed" : "Preliminary: some variables are unreviewed (not treated as No)"}>
          {r.result.weightedCoverage.toFixed(2)}%{!r.result.isComplete && "*"}
        </span>
      ),
    },
    { key: "crit", header: "Criticality", value: (r) => r.entity.criticality, hidden: true, cell: (r) => <span className="text-xs">{humanize(r.entity.criticality)}</span> },
    { key: "band", header: "Priority band", value: (r) => assignPriorityBand(r.result.weightedCoverage, bands, r.result.isComplete), filter: true },
    {
      key: "reason",
      header: "Mapping reasoning",
      value: (r) => vars.filter((v) => r.mappings[v.id].reason).map((v) => `${v.code}: ${r.mappings[v.id].reason}`).join(" | "),
      hidden: true,
      cell: (r) => (
        <div className="max-w-[320px] text-xs text-slate-600 dark:text-slate-300">
          {vars
            .filter((v) => r.mappings[v.id].value === "yes" && r.mappings[v.id].reason)
            .map((v) => (
              <div key={v.id}>
                <b>{v.code}</b>: {r.mappings[v.id].reason}
              </div>
            ))}
        </div>
      ),
    },
    {
      key: "status",
      header: "Review status",
      value: (r) => (r.result.status === "approved" ? "approved" : r.result.isComplete ? "preliminary" : "incomplete"),
      filter: true,
      cell: (r) => {
        const unc = vars.some((v) => r.mappings[v.id].value !== "unreviewed" && !r.mappings[v.id].userReviewed);
        return (
          <div className="flex flex-col gap-0.5">
            <Badge status={r.result.status === "approved" ? "approved" : r.result.isComplete ? "preliminary" : "requires_review"}>{r.result.status === "approved" ? "Approved" : r.result.isComplete ? "Preliminary" : "Incomplete"}</Badge>
            {unc && <Badge className="bg-violet-50 text-violet-700 ring-violet-200">AI unconfirmed</Badge>}
          </div>
        );
      },
    },
    {
      key: "edit",
      header: "",
      value: () => "",
      sortable: false,
      noSearch: true,
      cell: (r) =>
        !readOnly && (
          <Button size="xs" variant="ghost" aria-label={`Edit reasons for ${r.entity.name}`} onClick={() => setEditRow(r)}>
            <Pencil className="h-3 w-3" />
          </Button>
        ),
    },
    { key: "fw", header: "Framework", value: () => `v${matrix.version.version}`, hidden: true },
  ];

  return (
    <>
      <PageHeader
        eyebrow={`${client.name} · framework v${matrix.version.version} (${matrix.version.status})`}
        title="Entity Weighting"
        description="Binary applicability per decision variable. Variable Count, Variable Coverage and Weighted Decision Coverage are calculated by deterministic application code - never by AI, never from prompt counts. Weighting controls research attention, not article quantity."
        actions={
          <>
            {versions.length > 1 && (
              <Select aria-label="Framework version" className="w-auto" value={matrix.version.id} onChange={(e) => router.push(`/p/${projectId}/weighting?version=${e.target.value}`)}>
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.version} ({v.status})
                  </option>
                ))}
              </Select>
            )}
            {!readOnly && (
              <Button onClick={() => setImp(true)} disabled={!!busy}>
                Import existing weightings
              </Button>
            )}
          </>
        }
      />
      {readOnly && <Notice tone="info">This is a superseded framework version. Its historical scores are read-only and remain associated with this version.</Notice>}
      {!readOnly &&
        versions
          .filter((v) => v.status === "superseded")
          .slice(0, 1)
          .map((v) => (
            <div key={v.id} className="mb-3 flex flex-wrap items-center gap-2">
              <Notice tone="info">A previous version (v{v.version}) exists. You can explicitly carry its Yes/No decisions over (matching variable codes); carried values must be re-confirmed before approval.</Notice>
              <Button size="sm" onClick={() => run("weighting.carryOver", { clientId: client.id, fromVersionId: v.id, toVersionId: matrix.version.id }, { success: (n: number) => `${n} mappings carried over and recalculated` })}>
                Carry over from v{v.version} and recalculate
              </Button>
            </div>
          ))}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Approved entities" value={rows.length} />
        <Stat label="Fully mapped" value={complete.length} hint={`${rows.length ? Math.round((complete.length / rows.length) * 100) : 0}% entity mapping coverage`} />
        <Stat label="AI values unconfirmed" value={unconfirmed} tone={unconfirmed ? "warn" : undefined} />
        <Stat label="Approved results" value={rows.filter((r) => r.result.status === "approved").length} tone="ok" />
        <Stat label="Entity set" value={<Badge status={client.entitySetStatus === "in_review" ? "requires_review" : client.entitySetStatus} />} hint="must be approved before final weighting" />
      </div>
      {!readOnly && (
        <div className="mb-4">
          <AiPanel
            operation="variable_mapping"
            title="Entity-Variable Applicability Mapping"
            description="AI suggests Yes/No + reason per variable. Suggestions never overwrite values you set and must be confirmed. The app calculates all percentages."
            clientId={client.id}
            modes={["missing_only", "selected", "regenerate_selected", "full"]}
            selectedIds={selected}
          />
        </div>
      )}
      <DataTable
        rows={rows}
        rowId={(r) => r.entity.id}
        storageKey="weighting"
        dense
        initialSort={{ key: "code", dir: "asc" }}
        bulkActions={
          readOnly
            ? undefined
            : (ids, clear) => (
                <>
                  <Button size="xs" onClick={() => setSelected(ids)}>
                    Use for AI ({ids.length})
                  </Button>
                  <Button size="xs" onClick={() => run("weighting.confirm", { clientId: client.id, versionId: matrix.version.id, entityIds: ids }, { success: (n: number) => `${n} values confirmed` })}>
                    Confirm AI values
                  </Button>
                  <Button size="xs" variant="success" onClick={() => run("weighting.approve", { clientId: client.id, versionId: matrix.version.id, entityIds: ids }, { success: "Weighting approved" }).then(clear)}>
                    Approve results
                  </Button>
                  <Select aria-label="Bulk variable" value={bulkVar} onChange={(e) => setBulkVar(e.target.value)} className="h-6 w-auto text-xs">
                    <option value="">Set variable…</option>
                    {vars.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.code} {v.name}
                      </option>
                    ))}
                  </Select>
                  {(["yes", "no", "unreviewed"] as const).map((val) => (
                    <Button
                      key={val}
                      size="xs"
                      disabled={!bulkVar}
                      onClick={() => run("weighting.set", { clientId: client.id, versionId: matrix.version.id, changes: ids.map((id) => ({ entityId: id, variableId: bulkVar, value: val })) }, { success: `Set ${val}` })}
                    >
                      {humanize(val)}
                    </Button>
                  ))}
                </>
              )
        }
        columns={columns}
      />
      <p className="mt-2 flex items-center gap-1 text-[11px] text-slate-500">
        <Info className="h-3 w-3" /> * = preliminary (unreviewed variables are not treated as No). Dashed purple outline = AI suggestion awaiting confirmation. Weighted Decision Coverage = sum of fixed weights of variables marked Yes (not normalised).
      </p>
      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <Card title="Weighted decision coverage distribution" description="Only fully mapped entities. Use it to configure bands - bands are not scientifically validated thresholds.">
          <VBar data={dist.map((d) => ({ name: d.bucket, value: d.count }))} />
        </Card>
        <Card
          title="Priority bands (research attention)"
          description="Bands control research depth only. 80% weight does not mean eight articles; no minimum topic count per entity. Example labels need thresholds set after reviewing the distribution."
          actions={
            <Button size="sm" variant="primary" onClick={() => run("weighting.bands", { clientId: client.id, bands }, { success: "Bands saved" })}>
              Save bands
            </Button>
          }
        >
          <div className="space-y-2">
            {bands.map((b, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input aria-label="Band label" value={b.label} onChange={(e) => setBands(bands.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                <span className="text-xs whitespace-nowrap">≥</span>
                <Input aria-label="Minimum percent" type="number" className="w-24" value={b.minPct} onChange={(e) => setBands(bands.map((x, j) => (j === i ? { ...x, minPct: Number(e.target.value) } : x)))} />
                <span className="text-xs">%</span>
                <Button size="xs" variant="ghost" onClick={() => setBands(bands.filter((_, j) => j !== i))}>
                  Remove
                </Button>
              </div>
            ))}
            <div className="flex gap-2">
              <Button size="sm" onClick={() => setBands([...bands, { label: "", minPct: 0 }])}>
                Add band
              </Button>
              {bands.length === 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setBands([
                      { label: "Primary", minPct: 50 },
                      { label: "Strong", minPct: 35 },
                      { label: "Supporting", minPct: 20 },
                      { label: "Contextual", minPct: 0 },
                    ])
                  }
                >
                  Use example labels
                </Button>
              )}
            </div>
          </div>
        </Card>
      </div>
      {editRow && <ReasonDialog row={editRow} vars={vars} onClose={() => setEditRow(null)} clientId={client.id} versionId={matrix.version.id} />}
      <ImportWizard open={imp} onClose={() => setImp(false)} kind="weightings" action="weighting.import" scope={{ clientId: client.id }} />
    </>
  );
}

function ReasonDialog({ row, vars, onClose, clientId, versionId }: { row: Row; vars: any[]; onClose: () => void; clientId: string; versionId: string }) {
  const { run, busy } = useAction();
  const [m, setM] = useState<Record<string, { value: MappingValue; reason: string }>>(Object.fromEntries(vars.map((v) => [v.id, { value: row.mappings[v.id].value, reason: row.mappings[v.id].reason }])));
  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={`${row.entity.code} ${row.entity.name} - variable mapping`}
      description="Mark Yes only when the relationship is direct and material. Every Yes should have a concise reason."
      footer={
        <Button
          variant="primary"
          loading={!!busy}
          onClick={async () => {
            await run("weighting.set", { clientId, versionId, changes: vars.map((v) => ({ entityId: row.entity.id, variableId: v.id, value: m[v.id].value, reason: m[v.id].reason })) }, { success: "Mapping saved" });
            onClose();
          }}
        >
          Save
        </Button>
      }
    >
      <div className="space-y-2">
        {vars.map((v) => (
          <div key={v.id} className="grid grid-cols-[1fr_120px] gap-2 sm:grid-cols-[220px_120px_1fr]">
            <div className="text-[13px]">
              <b>{v.code}</b> {v.name} <span className="text-slate-400">({Number(v.weight)}%)</span>
            </div>
            <Select value={m[v.id].value} onChange={(e) => setM({ ...m, [v.id]: { ...m[v.id], value: e.target.value as MappingValue } })}>
              <option value="yes">Yes</option>
              <option value="no">No</option>
              <option value="unreviewed">Unreviewed</option>
            </Select>
            <Textarea className="col-span-2 min-h-[34px] sm:col-span-1" placeholder="Reason (required for Yes)" value={m[v.id].reason} onChange={(e) => setM({ ...m, [v.id]: { ...m[v.id], reason: e.target.value } })} />
          </div>
        ))}
      </div>
    </Dialog>
  );
}
