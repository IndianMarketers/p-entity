"use client";
import { useState } from "react";
import { History, Pencil } from "lucide-react";
import { Badge, Button, Dialog, Field, Input, Notice, Select, Textarea, humanize } from "./ui";
import { DataTable, type Column } from "./data-table";
import { useAction, rpc } from "./rpc";
import { DESTINATIONS, INTENTS, DEPTHS, PLACEMENTS } from "@/lib/ai/operations";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type TopicRow = any;

/** Search intent in everyday words. */
const INTENT_LABELS: Record<string, string> = {
  informational: "Learning",
  commercial_investigation: "Comparing options",
  transactional: "Ready to buy",
  navigational: "Looking for a brand",
  mixed: "Mixed",
  requires_review: "Not sure yet",
};
const intentLabel = (v: string) => INTENT_LABELS[v] ?? humanize(v);

export function TopicTable({ topics, projectId, prompts, stages, genres, onSelect, storageKey = "topics", compact }: { topics: TopicRow[]; projectId: string; prompts: Array<{ id: string; code: string; text: string }>; stages: string[]; genres: string[]; onSelect?: (ids: string[]) => void; storageKey?: string; compact?: boolean }) {
  const { run } = useAction();
  const [edit, setEdit] = useState<TopicRow | null>(null);
  const [hist, setHist] = useState<{ t: TopicRow; rows: any[] } | null>(null);
  const columns: Column<TopicRow>[] = [
    // Shown by default: just the topic, what it is about, why people search it, and its status.
    {
      key: "narrow",
      header: "Topic",
      value: (r) => r.narrowTopic,
      width: 380,
      cell: (r) => (
        <div>
          <div className="font-medium text-slate-900 dark:text-slate-100">{r.narrowTopic}</div>
          <div className="mt-0.5 text-xs text-slate-400">{r.code}</div>
        </div>
      ),
    },
    { key: "primary", header: "About", value: (r) => r.primary?.name ?? "", filter: true, width: 140 },
    { key: "intent", header: "Searcher is", value: (r) => intentLabel(r.searchIntent), filter: true, width: 110, cell: (r) => <span className="text-xs">{intentLabel(r.searchIntent)}</span> },
    {
      key: "review",
      header: "Status",
      value: (r) => r.reviewStatus,
      filter: true,
      width: 110,
      cell: (r) => (
        <div className="flex flex-col items-start gap-0.5">
          <Badge status={r.reviewStatus} />
          {r.mergedIntoCode && <span className="text-xs text-slate-400">merged into {r.mergedIntoCode}</span>}
          {r.isOutdated && <Badge status="outdated" />}
        </div>
      ),
    },
    // Everything else stays available from the Columns menu, hidden by default.
    { key: "code", header: "Topic ID", value: (r) => r.code, hidden: true },
    { key: "client", header: "Client", value: (r) => r.client, hidden: true },
    { key: "project", header: "Project", value: (r) => r.project, hidden: true },
    { key: "context", header: "Context", value: (r) => r.contextLabel, hidden: true, filter: true },
    { key: "type", header: "Topic type", value: (r) => (r.topicType === "generic" ? "Generic" : "Context-specific"), filter: true, hidden: true },
    { key: "family", header: "Entity family", value: (r) => r.primary?.family ?? "", filter: true, hidden: true },
    { key: "pid", header: "Primary entity ID", value: (r) => r.primary?.code ?? "", hidden: true },
    { key: "weight", header: "Importance", value: (r) => r.primaryWeight ?? -1, hidden: true, cell: (r) => (r.primaryWeight === null ? <span className="text-slate-400">-</span> : <span className="tabular-nums">{r.primaryWeight}%</span>) },
    { key: "supporting", header: "Supporting entities", value: (r) => r.supporting.map((s: any) => s.name).join("; "), width: 170, hidden: true, cell: (r) => <span className="text-xs">{r.supporting.map((s: any) => s.name).join("; ")}</span> },
    { key: "count", header: "Entity count", value: (r) => r.entityCount, hidden: true },
    { key: "attr", header: "Angle", value: (r) => r.attribute, hidden: true },
    { key: "instances", header: "Named context instances", value: (r) => r.contexts.map((c: any) => c.name).join("; "), hidden: true },
    { key: "genre", header: "Content genre", value: (r) => r.contentGenre, filter: true, hidden: true },
    { key: "broad", header: "Broad topic", value: (r) => r.broadTopic, width: 140, hidden: true },
    { key: "medium", header: "Medium topic", value: (r) => r.mediumTopic, width: 170, hidden: true },
    { key: "depth", header: "Topic depth", value: (r) => r.topicDepth, filter: true, hidden: true },
    { key: "stage", header: "Buyer stage", value: (r) => r.buyerStage, filter: true, hidden: true },
    {
      key: "prompts",
      header: "Linked prompts",
      value: (r) => r.prompts.map((p: any) => p.text).join(" | "),
      hidden: true,
      width: 220,
      cell: (r) => (
        <div className="max-w-[300px] space-y-0.5 text-xs">
          {r.prompts.slice(0, 4).map((p: any) => (
            <div key={p.id}>
              <b>{p.code}</b> {p.text} <span className="text-slate-400">[{humanize(p.placement)}]</span>
            </div>
          ))}
          {r.prompts.length > 4 && <div className="text-slate-400">+{r.prompts.length - 4} more</div>}
        </div>
      ),
    },
    { key: "role", header: "Suggested content role", value: (r) => r.contentRole, filter: true, hidden: true, cell: (r) => <span className="text-xs">{humanize(r.contentRole)}</span> },
    { key: "url", header: "Target destination URL", value: (r) => r.targetUrl, hidden: true },
    { key: "anchor", header: "Anchor concept", value: (r) => r.anchorConcept, hidden: true },
    { key: "relsrc", header: "Relationship source", value: (r) => r.relationshipSource, hidden: true },
    { key: "refs", header: "Source references", value: (r) => [r.relationshipCode, ...r.lineageCodes].filter(Boolean).join(", "), hidden: true },
    { key: "cons", header: "Consolidation", value: (r) => r.consolidationStatus, filter: true, hidden: true, cell: (r) => <Badge status={r.consolidationStatus === "unique_candidate" ? undefined : r.consolidationStatus}>{humanize(r.consolidationStatus)}{r.mergedIntoCode ? ` → ${r.mergedIntoCode}` : ""}</Badge> },
    { key: "notes", header: "Notes", value: (r) => r.notes },
    {
      key: "actions",
      header: "",
      value: () => "",
      sortable: false,
      noSearch: true,
      cell: (r) => (
        <div className="flex">
          <Button size="xs" variant="ghost" aria-label={`Edit ${r.code}`} onClick={() => setEdit(r)}>
            <Pencil className="h-3 w-3" />
          </Button>
          <Button size="xs" variant="ghost" aria-label={`History of ${r.code}`} onClick={async () => setHist({ t: r, rows: await rpc("topics.history", { projectId, id: r.id }) })}>
            <History className="h-3 w-3" />
          </Button>
        </div>
      ),
    },
  ];
  return (
    <>
      <DataTable
        rows={topics}
        rowId={(r) => r.id}
        storageKey={`${storageKey}-simple`}
        rowClassName={(r) => (r.reviewStatus === "rejected" || r.mergedIntoId ? "opacity-60" : "")}
        bulkActions={(ids, clear) => (
          <>
            <Button size="xs" variant="success" onClick={() => run("topics.review", { projectId, ids, status: "approved_for_export" }, { success: "Approved for export / manual validation" }).then(clear)}>
              Approve for export
            </Button>
            <Button size="xs" onClick={() => run("topics.review", { projectId, ids, status: "needs_review" }, { success: "Marked needs review" }).then(clear)}>
              Needs review
            </Button>
            <Button size="xs" onClick={() => run("topics.review", { projectId, ids, status: "candidate" }, { success: "Back to candidate" }).then(clear)}>
              Back to candidate
            </Button>
            <Button size="xs" variant="danger" onClick={() => run("topics.review", { projectId, ids, status: "rejected" }, { success: "Rejected" }).then(clear)}>
              Reject
            </Button>
          </>
        )}
        onSelectionChange={onSelect}
        columns={columns}
      />
      {edit && <EditTopic topic={edit} projectId={projectId} prompts={prompts} stages={stages} genres={genres} onClose={() => setEdit(null)} />}
      <Dialog open={!!hist} onClose={() => setHist(null)} title={`History - ${hist?.t.code}`} wide>
        <ol className="space-y-1.5 text-xs">
          {hist?.rows.map((h) => (
            <li key={h.id} className="rounded border border-slate-200 p-2 dark:border-slate-700">
              <b>{humanize(h.action)}</b> <span className="text-slate-400">{new Date(h.createdAt).toLocaleString()}</span>
              {h.snapshot?.narrowTopic && <div className="text-slate-500">{h.snapshot.narrowTopic}</div>}
            </li>
          ))}
        </ol>
      </Dialog>
    </>
  );
}

function EditTopic({ topic, projectId, prompts, stages, genres, onClose }: { topic: TopicRow; projectId: string; prompts: Array<{ id: string; code: string; text: string }>; stages: string[]; genres: string[]; onClose: () => void }) {
  const { run, busy } = useAction();
  const [v, setV] = useState({
    broadTopic: topic.broadTopic,
    mediumTopic: topic.mediumTopic,
    narrowTopic: topic.narrowTopic,
    attribute: topic.attribute,
    topicType: topic.topicType,
    searchIntent: topic.searchIntent,
    buyerStage: topic.buyerStage,
    contentGenre: topic.contentGenre,
    topicDepth: topic.topicDepth,
    contentRole: topic.contentRole,
    anchorConcept: topic.anchorConcept,
    reason: topic.reason,
    notes: topic.notes,
    primaryEntityName: topic.primary?.name ?? "",
  });
  // the AI quality check writes "(better entity: X)" into the notes - offer it as a one-click fix
  // names can contain brackets ("Floor Space Index (FSI) / Plot Ratio"): read up to the line's last ")"
  const suggested = /\(better entity: (.+)\)\s*$/m.exec(topic.notes ?? "")?.[1]?.trim() ?? "";
  const [links, setLinks] = useState<Array<{ promptId: string; placement: string }>>(topic.prompts.map((p: any) => ({ promptId: p.id, placement: p.placement })));
  const [targets, setTargets] = useState<Array<{ url: string; anchorConcept: string; isPrimary: boolean }>>(topic.targets.map((t: any) => ({ url: t.url, anchorConcept: t.anchorConcept, isPrimary: t.isPrimary })));
  const [pq, setPq] = useState("");
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <Dialog
      open
      wide="xl"
      onClose={onClose}
      title={`Edit topic ${topic.code}`}
      description="This is an unvalidated research hypothesis. Changes are versioned in the topic history."
      footer={
        <Button
          variant="primary"
          loading={!!busy}
          onClick={async () => {
            await run("topics.update", { projectId, id: topic.id, patch: v }, { refresh: false });
            const pages = targets.filter((t) => t.url);
            await run("topics.setPrompts", { projectId, id: topic.id, links }, { refresh: !pages.length, success: pages.length ? undefined : "Topic saved" });
            if (pages.length) await run("topics.setTargets", { projectId, id: topic.id, pages }, { success: "Topic saved" });
            onClose();
          }}
        >
          Save
        </Button>
      }
    >
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          <Field label="Broad topic">
            <Input value={v.broadTopic} onChange={set("broadTopic")} />
          </Field>
          <Field label="Medium topic">
            <Input value={v.mediumTopic} onChange={set("mediumTopic")} />
          </Field>
          <Field label="Narrow topic">
            <Textarea value={v.narrowTopic} onChange={set("narrowTopic")} className="min-h-[48px]" />
          </Field>
          <Field label="About (primary entity - must be an approved entity name)">
            <Input value={v.primaryEntityName} onChange={set("primaryEntityName")} />
            {suggested && suggested.toLowerCase() !== v.primaryEntityName.trim().toLowerCase() && (
              <button type="button" className="mt-1 text-[11px] text-brand-700 underline dark:text-brand-100" onClick={() => setV({ ...v, primaryEntityName: suggested })}>
                Use the AI check&apos;s suggestion: {suggested}
              </button>
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Topic type">
              <Select value={v.topicType} onChange={set("topicType")}>
                <option value="generic">Generic</option>
                <option value="context_specific">Context-specific</option>
              </Select>
            </Field>
            <Field label="Attribute / relationship">
              <Input value={v.attribute} onChange={set("attribute")} />
            </Field>
            <Field label="Preliminary intent">
              <Select value={v.searchIntent} onChange={set("searchIntent")}>
                {INTENTS.map((x) => (
                  <option key={x} value={x}>
                    {humanize(x)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Buyer / customer stage">
              <Select value={v.buyerStage} onChange={set("buyerStage")}>
                <option value="">-</option>
                {[...new Set([...stages, v.buyerStage].filter(Boolean))].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </Select>
            </Field>
            <Field label="Content genre">
              <Input list="genres" value={v.contentGenre} onChange={set("contentGenre")} />
              <datalist id="genres">
                {genres.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </Field>
            <Field label="Topic depth">
              <Select value={v.topicDepth} onChange={set("topicDepth")}>
                {DEPTHS.map((x) => (
                  <option key={x} value={x}>
                    {humanize(x)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Suggested content role">
              <Select value={v.contentRole} onChange={set("contentRole")}>
                {DESTINATIONS.map((x) => (
                  <option key={x} value={x}>
                    {humanize(x)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Suggested anchor concept">
              <Input value={v.anchorConcept} onChange={set("anchorConcept")} />
            </Field>
          </div>
          <Field label="Reason for topic (customer research problem)">
            <Textarea value={v.reason} onChange={set("reason")} />
          </Field>
          <Field label="Notes">
            <Textarea value={v.notes} onChange={set("notes")} className="min-h-[48px]" />
          </Field>
        </div>
        <div className="space-y-3">
          <div>
            <div className="mb-1 text-xs font-medium">Exact prompts &amp; placement (wording preserved)</div>
            <div className="space-y-1">
              {links.map((l, i) => {
                const p = prompts.find((x) => x.id === l.promptId);
                return (
                  <div key={l.promptId} className="flex items-start gap-2 text-xs">
                    <span className="flex-1">
                      <b>{p?.code}</b> {p?.text}
                    </span>
                    <Select aria-label="Placement" className="h-7 w-40 text-xs" value={l.placement} onChange={(e) => setLinks(links.map((x, j) => (j === i ? { ...x, placement: e.target.value } : x)))}>
                      {PLACEMENTS.map((x) => (
                        <option key={x} value={x}>
                          {humanize(x)}
                        </option>
                      ))}
                    </Select>
                    <Button size="xs" variant="ghost" onClick={() => setLinks(links.filter((_, j) => j !== i))}>
                      ×
                    </Button>
                  </div>
                );
              })}
            </div>
            <Input className="mt-2" placeholder="Search prompts to link…" value={pq} onChange={(e) => setPq(e.target.value)} />
            {pq && (
              <div className="mt-1 max-h-40 overflow-y-auto rounded border border-slate-200 text-xs dark:border-slate-700">
                {prompts
                  .filter((p) => p.text.toLowerCase().includes(pq.toLowerCase()) && !links.some((l) => l.promptId === p.id))
                  .map((p) => (
                    <button key={p.id} className="block w-full px-2 py-1 text-left hover:bg-slate-50 dark:hover:bg-slate-800" onClick={() => setLinks([...links, { promptId: p.id, placement: "requires_review" }])}>
                      <b>{p.code}</b> {p.text}
                    </button>
                  ))}
              </div>
            )}
          </div>
          <div>
            <div className="mb-1 text-xs font-medium">Target destination pages (provided / verified URLs only)</div>
            {targets.map((t, i) => (
              <div key={i} className="mb-1 flex gap-2">
                <Input value={t.url} placeholder="https://" onChange={(e) => setTargets(targets.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} />
                <Input value={t.anchorConcept} placeholder="Anchor concept" onChange={(e) => setTargets(targets.map((x, j) => (j === i ? { ...x, anchorConcept: e.target.value } : x)))} />
                <label className="flex items-center gap-1 text-xs">
                  <input type="radio" name="primary" checked={t.isPrimary} onChange={() => setTargets(targets.map((x, j) => ({ ...x, isPrimary: j === i })))} /> primary
                </label>
                <Button size="xs" variant="ghost" onClick={() => setTargets(targets.filter((_, j) => j !== i))}>
                  ×
                </Button>
              </div>
            ))}
            <Button size="xs" onClick={() => setTargets([...targets, { url: "", anchorConcept: "", isPrimary: targets.length === 0 }])}>
              Add target page
            </Button>
          </div>
          <Notice tone="info">
            Primary: {topic.primary?.code} {topic.primary?.name} ({topic.primaryWeight ?? "-"}%). Supporting: {topic.supporting.map((s: any) => `${s.name}${s.weight !== null ? ` (${s.weight}%)` : ""}`).join(", ") || "none"}. Entity count {topic.entityCount}. Entity weights are shown individually and never summed into a topic score.
          </Notice>
          {topic.lineageCodes.length > 0 && <Notice tone="info">Consolidated from: {topic.lineageCodes.join(", ")}</Notice>}
        </div>
      </div>
    </Dialog>
  );
}
