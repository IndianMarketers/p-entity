"use client";
import { useMemo, useState } from "react";
import { StepGuide, MoreMenu } from "@/components/step-guide";
import { Badge, Button, Card, Dialog, Field, Input, Notice, PageHeader, Select, Stat, Tabs, Textarea, humanize } from "@/components/ui";
import { DataTable, EditableText } from "@/components/data-table";
import { ImportWizard } from "@/components/import-wizard";
import { AiPanel } from "@/components/ai-panel";
import { useAction } from "@/components/rpc";
import { RELATIONSHIP_TYPES } from "@/lib/ai/operations";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Ent = { id: string; code: string; name: string; familyName: string };

export function RelationshipsView({ project, client, relationships, entities, contexts, prompts }: { project: any; client: any; relationships: any[]; entities: Ent[]; contexts: any[]; prompts: any[] }) {
  const { run, busy } = useAction();
  const [tab, setTab] = useState("table");
  const [imp, setImp] = useState(false);
  const [add, setAdd] = useState(false);
  const [family, setFamily] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const families = [...new Set(entities.map((e) => e.familyName))].sort();
  const pid = project.id;
  const pending = relationships.filter((r) => r.reviewStatus === "pending").length;

  return (
    <>
      <PageHeader
        eyebrow={`${client.name} / ${project.name}`}
        title="Relationships"
        actions={
          <>
            <MoreMenu
              items={[
                { label: "Add a relationship by hand", onClick: () => setAdd(true) },
                { label: "Import from Excel/CSV", onClick: () => setImp(true) },
              ]}
            />
            <Button variant="success" disabled={!!project.relationshipsApprovedAt} loading={busy === "relationships.approveLayer"} onClick={() => run("relationships.approveLayer", { projectId: pid }, { success: "Relationship layer approved", key: "relationships.approveLayer" })}>
              {project.relationshipsApprovedAt ? "Relationships approved" : "Approve relationship layer"}
            </Button>
          </>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Relationships" value={relationships.length} />
        <Stat label="Approved" value={relationships.filter((r) => r.reviewStatus === "approved").length} tone="ok" />
        <Stat label="Pending review" value={pending} tone={pending ? "warn" : undefined} />
        <Stat label="Primary entities covered" value={new Set(relationships.map((r) => r.primaryEntityId)).size} hint={`of ${entities.length} approved`} />
      </div>
      <StepGuide step="relationships" />
      <div className="mb-3">
        <AiPanel
          operation="relationship_generation"
          title="Find relationships with AI"
          description="Starts with the highest-scoring entities. Suggestions wait for your approval below."
          projectId={pid}
          params={family ? { familyName: family } : undefined}
          modes={["missing_only", "selected", "full"]}
          selectedIds={selected}
          buttonLabel="Find with AI"
        />
        <details className="mt-1 text-xs text-slate-500">
          <summary className="cursor-pointer">Only one entity family…</summary>
          <div className="mt-1 flex items-center gap-2">
            <Select value={family} onChange={(e) => setFamily(e.target.value)} className="h-7 w-auto text-xs">
              <option value="">All families</option>
              {families.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </Select>
            <span>Limits the AI step above to this family.</span>
          </div>
        </details>
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "table", label: "Table" },
          { key: "graph", label: "Graph (filtered)" },
        ]}
      />
      <div className="mt-3">
        {tab === "table" ? (
          <DataTable
            rows={relationships}
            rowId={(r) => r.id}
            storageKey="relationships-simple"
            onSelectionChange={(ids) => setSelected([...new Set(relationships.filter((r) => ids.includes(r.id)).map((r) => r.primaryEntityId as string))])}
            bulkActions={(ids, clear) => (
              <>
                <Button size="xs" variant="success" onClick={() => run("relationships.review", { projectId: pid, ids, status: "approved" }, { success: "Approved" }).then(clear)}>
                  Approve
                </Button>
                <Button size="xs" variant="danger" onClick={() => run("relationships.review", { projectId: pid, ids, status: "rejected" }, { success: "Rejected" }).then(clear)}>
                  Reject
                </Button>
                <Button size="xs" onClick={() => run("relationships.review", { projectId: pid, ids, status: "pending" }, { success: "Reset" }).then(clear)}>
                  Back to pending
                </Button>
              </>
            )}
            columns={[
              // Main view: one readable "Main entity + combined with" cell, the question it answers, and the status.
              {
                key: "rel",
                header: "Relationship",
                value: (r) => `${r.primary?.name ?? ""} ${r.supporting.map((s: any) => s.name).join(" ")}`,
                width: 300,
                cell: (r) => (
                  <div className="max-w-[380px] py-0.5 leading-snug">
                    <span className="font-semibold text-slate-900 dark:text-white">{r.primary?.name}</span>
                    {r.supporting.length > 0 && (
                      <>
                        <span className="px-1.5 text-slate-400">+</span>
                        <span className="text-slate-700 dark:text-slate-300">{r.supporting.map((s: any) => s.name).join(", ")}</span>
                      </>
                    )}
                  </div>
                ),
              },
              {
                key: "desc",
                header: "Question it answers",
                value: (r) => r.description,
                width: 260,
                cell: (r) => (
                  <div className="max-w-[340px]">
                    <EditableText multiline value={r.description} onSave={(v) => run("relationships.update", { projectId: pid, id: r.id, patch: { description: v } }, { success: "Saved" })} />
                  </div>
                ),
              },
              { key: "attr", header: "Angle", value: (r) => r.attribute, width: 120, cell: (r) => <EditableText value={r.attribute} onSave={(v) => run("relationships.update", { projectId: pid, id: r.id, patch: { attribute: v } }, { success: "Saved" })} /> },
              {
                key: "type",
                header: "Link",
                value: (r) => humanize(r.relationshipType),
                filter: true,
                cell: (r) => (
                  <Select
                    aria-label="How the entities are linked"
                    title="How the main entity is linked to the others"
                    className="h-7 w-auto border-transparent bg-transparent pl-1 text-xs text-slate-600 hover:border-slate-300 dark:bg-transparent dark:text-slate-300"
                    value={r.relationshipType}
                    onChange={(e) => run("relationships.update", { projectId: pid, id: r.id, patch: { relationshipType: e.target.value } }, { success: "Saved" })}
                  >
                    {RELATIONSHIP_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {humanize(t)}
                      </option>
                    ))}
                  </Select>
                ),
              },
              {
                key: "weight",
                header: "Score",
                value: (r) => r.primaryWeight ?? -1,
                cell: (r) => (r.primaryWeight === null ? <span className="text-slate-400">-</span> : <span className="text-slate-600 tabular-nums dark:text-slate-300" title="Score of the main entity (from Score entities)">{r.primaryWeight}%</span>),
              },
              { key: "status", header: "Status", value: (r) => r.reviewStatus, filter: true, cell: (r) => <Badge status={r.reviewStatus} /> },
              // Extra detail - off by default, switch on with "Columns".
              { key: "code", header: "ID", value: (r) => r.code, width: 60, hidden: true },
              { key: "family", header: "Family", value: (r) => r.primary?.family, filter: true, hidden: true },
              { key: "ctx", header: "Local places", value: (r) => r.contexts.map((c: any) => c.name).join("; "), hidden: true },
              { key: "prompts", header: "Linked prompts", value: (r) => r.prompts.map((p: any) => p.text).join(" | "), hidden: true, cell: (r) => <div className="max-w-[260px] space-y-0.5 text-xs">{r.prompts.map((p: any) => <div key={p.id}><b>{p.code}</b> {p.text}</div>)}</div> },
              { key: "source", header: "Source", value: (r) => r.source, filter: true, hidden: true, cell: (r) => <span className="text-xs">{humanize(r.source)}</span> },
            ]}
          />
        ) : (
          <Graph relationships={relationships} entities={entities} onSelectPrimaries={setSelected} />
        )}
      </div>
      {add && <AddRelationship projectId={pid} entities={entities} contexts={contexts} prompts={prompts} onClose={() => setAdd(false)} />}
      <ImportWizard open={imp} onClose={() => setImp(false)} kind="relationships" action="relationships.import" scope={{ projectId: pid }} />
    </>
  );
}

function Graph({ relationships, entities, onSelectPrimaries }: { relationships: any[]; entities: Ent[]; onSelectPrimaries: (ids: string[]) => void }) {
  const families = [...new Set(entities.map((e) => e.familyName))].sort();
  const primaries = [...new Map(relationships.filter((r) => r.primary).map((r) => [r.primary.id, r.primary])).values()];
  const [focus, setFocus] = useState<string>(primaries[0]?.id ?? "");
  const [fam, setFam] = useState("");
  const shown = useMemo(() => {
    let rels = relationships.filter((r) => r.reviewStatus !== "rejected");
    if (focus) rels = rels.filter((r) => r.primaryEntityId === focus || r.supporting.some((s: any) => s.id === focus));
    if (fam) rels = rels.filter((r) => r.primary?.family === fam);
    return rels.slice(0, 25);
  }, [relationships, focus, fam]);
  const nodes = useMemo(() => {
    const m = new Map<string, { id: string; label: string; primary: boolean }>();
    for (const r of shown) {
      if (r.primary) m.set(r.primary.id, { id: r.primary.id, label: r.primary.name, primary: true });
      for (const s of r.supporting) if (!m.has(s.id)) m.set(s.id, { id: s.id, label: s.name, primary: false });
    }
    return [...m.values()].slice(0, 40);
  }, [shown]);
  const W = 900,
    H = 520,
    cx = W / 2,
    cy = H / 2;
  const center = nodes.find((n) => n.id === focus) ?? nodes.find((n) => n.primary);
  const others = nodes.filter((n) => n !== center);
  const pos = new Map<string, { x: number; y: number }>();
  if (center) pos.set(center.id, { x: cx, y: cy });
  others.forEach((n, i) => {
    const a = (i / Math.max(1, others.length)) * Math.PI * 2;
    const rad = 200 + (i % 2) * 40;
    pos.set(n.id, { x: cx + Math.cos(a) * rad * 1.6, y: cy + Math.sin(a) * rad });
  });
  return (
    <Card
      title="Relationship graph"
      description="Filtered view (max 25 relationships / 40 nodes) to avoid unreadable graphs on large frameworks."
      actions={
        <>
          <Select aria-label="Focus entity" value={focus} onChange={(e) => setFocus(e.target.value)} className="h-7 w-auto text-xs">
            <option value="">All primaries</option>
            {primaries.map((p: any) => (
              <option key={p.id} value={p.id}>
                {p.code} {p.name}
              </option>
            ))}
          </Select>
          <Select aria-label="Family filter" value={fam} onChange={(e) => setFam(e.target.value)} className="h-7 w-auto text-xs">
            <option value="">All families</option>
            {families.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </Select>
          <Button size="xs" disabled={!focus} onClick={() => onSelectPrimaries(focus ? [focus] : [])}>
            Use focus for AI &quot;selected&quot;
          </Button>
        </>
      }
    >
      {nodes.length === 0 ? (
        <Notice tone="info">No relationships to display.</Notice>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} className="h-[520px] w-full" role="img" aria-label="Entity relationship graph">
          {shown.flatMap((r) =>
            r.supporting.map((s: any) => {
              const a = pos.get(r.primaryEntityId),
                b = pos.get(s.id);
              if (!a || !b) return null;
              return (
                <g key={`${r.id}-${s.id}`}>
                  <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={r.reviewStatus === "approved" ? "#2f5a8f" : "#cbd5e1"} strokeWidth={1.2} strokeDasharray={r.reviewStatus === "approved" ? undefined : "4 3"} />
                  <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 3} fontSize={9} fill="#64748b" textAnchor="middle">
                    {humanize(r.relationshipType)}
                  </text>
                </g>
              );
            }),
          )}
          {nodes.map((n) => {
            const p = pos.get(n.id)!;
            return (
              <g key={n.id} onClick={() => setFocus(n.id)} className="cursor-pointer">
                <circle cx={p.x} cy={p.y} r={n.id === center?.id ? 30 : 20} fill={n.primary ? "#1f3a5f" : "#e07a1f"} opacity={0.92} />
                <text x={p.x} y={p.y + (n.id === center?.id ? 44 : 33)} fontSize={11} textAnchor="middle" className="fill-slate-700 dark:fill-slate-200">
                  {n.label.length > 26 ? n.label.slice(0, 25) + "…" : n.label}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      <p className="text-[11px] text-slate-500">Dark nodes = primary entities, orange = supporting. Dashed edges = pending review. Click a node to focus.</p>
    </Card>
  );
}

function AddRelationship({ projectId, entities, contexts, prompts, onClose }: { projectId: string; entities: Ent[]; contexts: any[]; prompts: any[]; onClose: () => void }) {
  const { run, busy } = useAction();
  const [v, setV] = useState({ primaryEntityId: "", supportingEntityIds: [] as string[], attribute: "", relationshipType: "influences", customType: "", description: "", contextInstanceIds: [] as string[], promptIds: [] as string[] });
  const [sup, setSup] = useState("");
  const [pq, setPq] = useState("");
  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title="Add relationship"
      description="Manual relationships are recorded with source 'manual' and approved."
      footer={
        <Button
          variant="primary"
          disabled={!v.primaryEntityId || !v.supportingEntityIds.length}
          loading={!!busy}
          onClick={async () => {
            await run("relationships.create", { projectId, ...v }, { success: (r: any) => (r.duplicate ? "An identical relationship already exists" : "Relationship added") });
            onClose();
          }}
        >
          Add
        </Button>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Primary entity" required>
          <Select value={v.primaryEntityId} onChange={(e) => setV({ ...v, primaryEntityId: e.target.value })}>
            <option value="">Choose…</option>
            {entities.map((e) => (
              <option key={e.id} value={e.id}>
                {e.code} {e.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Supporting entities" required>
          <div className="flex gap-2">
            <Select value={sup} onChange={(e) => setSup(e.target.value)}>
              <option value="">Add…</option>
              {entities
                .filter((e) => e.id !== v.primaryEntityId && !v.supportingEntityIds.includes(e.id))
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.code} {e.name}
                  </option>
                ))}
            </Select>
            <Button disabled={!sup} onClick={() => (setV({ ...v, supportingEntityIds: [...v.supportingEntityIds, sup] }), setSup(""))}>
              Add
            </Button>
          </div>
          <div className="mt-1 flex flex-wrap gap-1">
            {v.supportingEntityIds.map((id) => (
              <button key={id} className="rounded bg-orange-50 px-1.5 py-0.5 text-xs text-orange-800 hover:line-through" onClick={() => setV({ ...v, supportingEntityIds: v.supportingEntityIds.filter((x) => x !== id) })}>
                {entities.find((e) => e.id === id)?.name} ×
              </button>
            ))}
          </div>
        </Field>
        <Field label="Attribute">
          <Input value={v.attribute} onChange={(e) => setV({ ...v, attribute: e.target.value })} />
        </Field>
        <Field label="Relationship type">
          <Select value={v.relationshipType} onChange={(e) => setV({ ...v, relationshipType: e.target.value })}>
            {RELATIONSHIP_TYPES.map((t) => (
              <option key={t} value={t}>
                {humanize(t)}
              </option>
            ))}
          </Select>
          {v.relationshipType === "custom" && <Input className="mt-1" placeholder="Custom label" value={v.customType} onChange={(e) => setV({ ...v, customType: e.target.value })} />}
        </Field>
        <Field label="Description" className="sm:col-span-2">
          <Textarea value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
        </Field>
        <Field label="Approved context instances">
          <div className="max-h-32 space-y-1 overflow-y-auto rounded border border-slate-200 p-2 text-xs dark:border-slate-700">
            {contexts.length === 0 && <span className="text-slate-400">None approved</span>}
            {contexts.map((c) => (
              <label key={c.id} className="flex items-center gap-2">
                <input type="checkbox" checked={v.contextInstanceIds.includes(c.id)} onChange={(e) => setV({ ...v, contextInstanceIds: e.target.checked ? [...v.contextInstanceIds, c.id] : v.contextInstanceIds.filter((x) => x !== c.id) })} />
                {c.code} {c.name}
              </label>
            ))}
          </div>
        </Field>
        <Field label="Exact prompts (optional)">
          <Input placeholder="Filter prompts…" value={pq} onChange={(e) => setPq(e.target.value)} />
          <div className="mt-1 max-h-32 space-y-1 overflow-y-auto rounded border border-slate-200 p-2 text-xs dark:border-slate-700">
            {prompts
              .filter((p) => !pq || p.text.toLowerCase().includes(pq.toLowerCase()))
              .slice(0, 100)
              .map((p) => (
                <label key={p.id} className="flex items-start gap-2">
                  <input type="checkbox" checked={v.promptIds.includes(p.id)} onChange={(e) => setV({ ...v, promptIds: e.target.checked ? [...v.promptIds, p.id] : v.promptIds.filter((x) => x !== p.id) })} />
                  <span>
                    <b>{p.code}</b> {p.text}
                  </span>
                </label>
              ))}
          </div>
        </Field>
      </div>
    </Dialog>
  );
}
