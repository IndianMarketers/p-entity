"use client";
import { useState } from "react";
import { Pencil, Plus, Upload, Sparkles } from "lucide-react";
import { Badge, Button, Card, Dialog, Field, Input, Notice, PageHeader, Select, Stat, Tabs, TagInput, Textarea, humanize } from "@/components/ui";
import { DataTable } from "@/components/data-table";
import { ImportWizard } from "@/components/import-wizard";
import { AiPanel } from "@/components/ai-panel";
import { useAction } from "@/components/rpc";
import { useApp } from "@/components/app-shell";

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
type Ent = { id: string; code: string; name: string; familyName: string };

export function PromptsView({ initialTab, project, client, prompts, summary, candidates, attributeCandidates, entities }: { initialTab: string; project: any; client: any; prompts: P[]; summary: any; candidates: any[]; attributeCandidates: any[]; entities: Ent[] }) {
  const { run, busy } = useAction();
  const [tab, setTab] = useState(initialTab);
  const [imp, setImp] = useState(false);
  const [add, setAdd] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [edit, setEdit] = useState<P | null>(null);
  const [np, setNp] = useState({ keyword: "", prompt: "", location: "", promptType: "unknown", notes: "" });
  const pendingCands = candidates.filter((c) => c.status === "pending" || c.status === "regenerate_requested");

  return (
    <>
      <PageHeader
        eyebrow={`${client.name} / ${project.name}`}
        title="Prompt Mapping"
        description="Existing keywords and prompts are used for entity discovery, missing-concept detection and future question coverage only. Prompt counts are descriptive - they never affect weighting, importance, topic priority or article counts."
        actions={
          <>
            <Button onClick={() => setImp(true)}>
              <Upload className="h-3.5 w-3.5" /> Import XLSX / CSV
            </Button>
            <Button onClick={() => setAdd(true)}>
              <Plus className="h-3.5 w-3.5" /> Add prompt
            </Button>
          </>
        }
      />
      {project.skipped && <Notice tone="info">This optional module is marked as skipped for the project (no prompt bank). You can still import prompts.</Notice>}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Stat label="Total prompts" value={summary.total} />
        <Stat label="Mapped" value={summary.mapped} tone="ok" />
        <Stat label="Unmapped" value={summary.unmapped} />
        <Stat label="With new entity candidates" value={summary.withNewEntityCandidates} />
        <Stat label="Distinct new candidates" value={summary.distinctNewEntityCandidates} />
        <Stat label="New attributes" value={summary.newAttributes} />
        <Stat label="Requires previous context" value={summary.requiresPreviousContext} hint={`${summary.ambiguous} ambiguous`} />
        <Stat label="Prompt mapping coverage" value={`${summary.promptMappingCoverage}%`} hint={`${summary.mapped}/${summary.identifiable} identifiable prompts`} />
      </div>
      <p className="mb-3 text-[11px] text-slate-500">
        Existing entity coverage: {summary.entitiesReferenced}/{summary.approvedEntities} approved entities referenced ({summary.existingEntityCoverage}%). Duplicates: {summary.exactDuplicates} exact, {summary.potentialOverlaps} potential overlaps, {summary.excludedDuplicates} excluded by user. All counts are descriptive only.
      </p>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "prompts", label: "Prompts", count: prompts.length },
          { key: "candidates", label: "New entity review", count: pendingCands.length },
          { key: "attributes", label: "New attributes", count: attributeCandidates.filter((a) => a.status === "pending").length },
        ]}
      />
      <div className="mt-3">
        {tab === "prompts" && (
          <>
            <div className="mb-3">
              <AiPanel
                operation="prompt_mapping"
                title="Semantic Prompt-to-Entity Mapping"
                description="Batched. Maps to approved entity IDs, separates attributes, flags new entities, project names and context-dependent prompts. User-reviewed prompts are preserved."
                projectId={project.id}
                modes={["missing_only", "selected", "regenerate_selected", "full"]}
                selectedIds={selected}
                disabledReason={entities.length ? undefined : "Approve entities first - prompts are mapped against the approved entity set."}
              />
            </div>
            <DataTable
              rows={prompts}
              rowId={(r) => r.id}
              storageKey="prompts"
              bulkActions={(ids, clear) => (
                <>
                  <Button size="xs" onClick={() => setSelected(ids)}>
                    Use for AI ({ids.length})
                  </Button>
                  <Button size="xs" onClick={() => run("prompts.markReviewed", { projectId: project.id, promptIds: ids }, { success: "Marked reviewed" }).then(clear)}>
                    Mark reviewed
                  </Button>
                  <Button size="xs" onClick={() => run("prompts.duplicates", { projectId: project.id, promptIds: ids, action: "keep" }, { success: "Kept" })}>
                    Keep (not duplicate)
                  </Button>
                  <Button size="xs" variant="danger" onClick={() => run("prompts.duplicates", { projectId: project.id, promptIds: ids, action: "exclude" }, { success: "Excluded from processing (rows retained)" })}>
                    Exclude duplicates
                  </Button>
                  <Button size="xs" onClick={() => run("prompts.duplicates", { projectId: project.id, promptIds: ids, action: "reset" }, { success: "Reset" })}>
                    Reset dedup
                  </Button>
                </>
              )}
              toolbar={
                <Button size="sm" variant="ghost" onClick={() => run("prompts.redetect", { projectId: project.id }, { success: (r: any) => `${r.exactDuplicates} exact / ${r.potentialOverlaps} overlaps newly flagged` })}>
                  Re-detect duplicates
                </Button>
              }
              columns={[
                { key: "code", header: "ID", value: (r) => r.code, width: 60 },
                { key: "keyword", header: "Keyword", value: (r) => r.keyword },
                { key: "prompt", header: "Exact prompt", value: (r) => r.promptText, width: 280, cell: (r) => <span className="whitespace-pre-wrap">{r.promptText}</span> },
                { key: "location", header: "Location", value: (r) => r.location, filter: true },
                {
                  key: "entities",
                  header: "Existing entity",
                  value: (r) => r.entities.map((e: any) => e.name).join("; "),
                  width: 180,
                  cell: (r) => (
                    <div className="flex flex-wrap gap-1">
                      {r.entities.map((e: any) => (
                        <span key={e.id} title={e.reasoning} className="rounded bg-brand-50 px-1.5 py-0.5 text-xs text-brand-700 dark:bg-slate-800 dark:text-brand-100">
                          {e.code} {e.name}
                        </span>
                      ))}
                    </div>
                  ),
                },
                { key: "attrs", header: "Attribute", value: (r) => r.attributes.filter((a: any) => !a.isNew).map((a: any) => a.name).join("; ") },
                { key: "new", header: "New entity", value: (r) => r.newEntities.map((n: any) => n.name).join("; "), cell: (r) => r.newEntities.map((n: any) => <Badge key={n.id} status={n.status === "pending" ? "new_entity_only" : n.status}>{n.name}</Badge>) },
                { key: "newattr", header: "New attribute", value: (r) => r.attributes.filter((a: any) => a.isNew).map((a: any) => a.name).join("; ") },
                { key: "context", header: "Location / project terms", value: (r) => r.contextTerms.map((t: any) => `${t.term} (${t.kind})`).join("; "), hidden: true },
                { key: "status", header: "Mapping status", value: (r) => r.mappingStatus, filter: true, cell: (r) => <Badge status={r.mappingStatus} /> },
                { key: "dup", header: "Duplicate", value: (r) => r.duplicateStatus, filter: true, cell: (r) => (r.duplicateStatus === "none" ? "" : <Badge status={r.duplicateStatus === "excluded" ? "excluded" : "requires_review"}>{humanize(r.duplicateStatus)} {r.duplicateOfCode && `of ${r.duplicateOfCode}`}</Badge>) },
                { key: "type", header: "Prompt type", value: (r) => r.promptType, filter: true, hidden: true },
                { key: "reason", header: "Reasoning", value: (r) => r.mappingReasoning, hidden: true },
                { key: "review", header: "Review", value: (r) => r.reviewStatus, filter: true, hidden: true },
                { key: "source", header: "Mapping source", value: (r) => r.mappingSource, filter: true, hidden: true },
                {
                  key: "edit",
                  header: "",
                  value: () => "",
                  sortable: false,
                  noSearch: true,
                  cell: (r) => (
                    <Button size="xs" variant="ghost" aria-label={`Edit mapping of ${r.code}`} onClick={() => setEdit(r)}>
                      <Pencil className="h-3 w-3" />
                    </Button>
                  ),
                },
              ]}
            />
          </>
        )}
        {tab === "candidates" && <CandidateQueue client={client} project={project} candidates={candidates} entities={entities} />}
        {tab === "attributes" && (
          <Card title="Newly discovered attributes" description="Approving adds the attribute to the entity (recorded in its revision history).">
            {attributeCandidates.length === 0 ? (
              <p className="text-xs text-slate-500">None yet.</p>
            ) : (
              <table className="w-full text-left text-[13px]">
                <thead className="text-[11px] text-slate-500 uppercase">
                  <tr>
                    <th className="py-1">Entity</th>
                    <th>Attribute</th>
                    <th>Source prompts</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {attributeCandidates.map((a) => (
                    <tr key={a.id} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="py-1.5">
                        {a.entityCode} {a.entityName}
                      </td>
                      <td className="font-medium">{a.name}</td>
                      <td>{a.sourcePromptIds.length}</td>
                      <td>
                        <Badge status={a.status} />
                      </td>
                      <td className="text-right whitespace-nowrap">
                        {a.status === "pending" && (
                          <>
                            <Button size="xs" variant="success" onClick={() => run("attributeCandidates.resolve", { clientId: client.id, id: a.id, decision: "approve" }, { success: "Attribute approved" })}>
                              Approve
                            </Button>{" "}
                            <Button size="xs" onClick={() => run("attributeCandidates.resolve", { clientId: client.id, id: a.id, decision: "reject" }, { success: "Rejected" })}>
                              Reject
                            </Button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        )}
      </div>
      <ImportWizard open={imp} onClose={() => setImp(false)} kind="prompts" action="prompts.import" scope={{ projectId: project.id }} />
      <Dialog
        open={add}
        onClose={() => setAdd(false)}
        title="Add prompt"
        footer={
          <Button
            variant="primary"
            disabled={!np.prompt.trim()}
            loading={busy === "prompts.add"}
            onClick={async () => {
              await run("prompts.add", { projectId: project.id, ...np }, { success: "Prompt added", key: "prompts.add" });
              setNp({ ...np, prompt: "", keyword: "" });
              setAdd(false);
            }}
          >
            Add
          </Button>
        }
      >
        <div className="space-y-3">
          <Field label="Exact prompt" required>
            <Textarea value={np.prompt} onChange={(e) => setNp({ ...np, prompt: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Keyword">
              <Input value={np.keyword} onChange={(e) => setNp({ ...np, keyword: e.target.value })} />
            </Field>
            <Field label="Location">
              <Input value={np.location} onChange={(e) => setNp({ ...np, location: e.target.value })} />
            </Field>
            <Field label="Prompt type">
              <Select value={np.promptType} onChange={(e) => setNp({ ...np, promptType: e.target.value })}>
                <option value="target">Target</option>
                <option value="generic">Generic</option>
                <option value="unknown">Unknown</option>
              </Select>
            </Field>
            <Field label="Notes">
              <Input value={np.notes} onChange={(e) => setNp({ ...np, notes: e.target.value })} />
            </Field>
          </div>
        </div>
      </Dialog>
      {edit && <EditMapping prompt={edit} entities={entities} projectId={project.id} onClose={() => setEdit(null)} />}
    </>
  );
}

function EditMapping({ prompt, entities, projectId, onClose }: { prompt: P; entities: Ent[]; projectId: string; onClose: () => void }) {
  const { run, busy } = useAction();
  const [ids, setIds] = useState<string[]>(prompt.entities.filter((e: any) => e.status === "approved").map((e: any) => e.id));
  const [status, setStatus] = useState<string>(["requires_previous_context", "ambiguous", "no_relevant_entity"].includes(prompt.mappingStatus) ? prompt.mappingStatus : "mapped");
  const [pick, setPick] = useState("");
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Edit mapping - ${prompt.code}`}
      description={<span className="whitespace-pre-wrap">&ldquo;{prompt.promptText}&rdquo; (exact wording is never modified)</span>}
      footer={
        <Button
          variant="primary"
          loading={!!busy}
          onClick={async () => {
            await run("prompts.setEntities", { projectId, promptId: prompt.id, entityIds: status === "mapped" ? ids : [], status: status === "mapped" && !ids.length ? "unmapped" : status }, { success: "Mapping saved (user reviewed)" });
            onClose();
          }}
        >
          Save
        </Button>
      }
    >
      <Field label="Status">
        <Select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="mapped">Mapped to entities</option>
          <option value="requires_previous_context">Requires previous context</option>
          <option value="ambiguous">Ambiguous</option>
          <option value="no_relevant_entity">No relevant entity</option>
        </Select>
      </Field>
      {status === "mapped" && (
        <div className="mt-3">
          <div className="mb-2 flex flex-wrap gap-1">
            {ids.map((id) => {
              const e = entities.find((x) => x.id === id);
              return (
                <button key={id} onClick={() => setIds(ids.filter((x) => x !== id))} className="rounded bg-brand-50 px-1.5 py-0.5 text-xs text-brand-700 hover:line-through">
                  {e?.code} {e?.name} ×
                </button>
              );
            })}
          </div>
          <div className="flex gap-2">
            <Select value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">Add approved entity…</option>
              {entities
                .filter((e) => !ids.includes(e.id))
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.code} {e.name} ({e.familyName})
                  </option>
                ))}
            </Select>
            <Button disabled={!pick} onClick={() => (setIds([...ids, pick]), setPick(""))}>
              Add
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function CandidateQueue({ client, project, candidates, entities }: { client: any; project: any; candidates: any[]; entities: Ent[] }) {
  const { run } = useAction();
  const { ai } = useApp();
  const [filter, setFilter] = useState("pending");
  const list = candidates.filter((c) => (filter === "all" ? true : filter === "pending" ? c.status === "pending" || c.status === "regenerate_requested" : c.status !== "pending"));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={filter} onChange={(e) => setFilter(e.target.value)} className="w-auto">
          <option value="pending">Pending review</option>
          <option value="resolved">Resolved</option>
          <option value="all">All</option>
        </Select>
        <span className="text-xs text-slate-500">Unapproved candidates are never used in topic generation. Approved new entities are added to the client set and must then be weighted.</span>
      </div>
      {list.length === 0 && <Notice tone="info">No candidates in this view.</Notice>}
      {list.map((c) => (
        <CandidateCard key={c.id} c={c} client={client} project={project} entities={entities} aiReady={ai.configured} run={run} />
      ))}
    </div>
  );
}

function CandidateCard({ c, client, project, entities, aiReady, run }: { c: any; client: any; project: any; entities: Ent[]; aiReady: boolean; run: any }) {
  const [name, setName] = useState(c.name);
  const [definition, setDefinition] = useState(c.definition);
  const [family, setFamily] = useState(c.familyName);
  const [attrs, setAttrs] = useState<string[]>(c.suggestedAttributes);
  const [target, setTarget] = useState(c.relatedEntities[0]?.id ?? "");
  const resolved = !(c.status === "pending" || c.status === "regenerate_requested");
  const act = (action: string, extra: Record<string, unknown> = {}) => run("candidates.resolve", { clientId: client.id, candidateId: c.id, action, projectId: project.id, ...extra }, { success: humanize(action) });
  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          {c.name} <Badge status={c.status} /> <Badge>{humanize(c.source)}</Badge>
          {c.previouslyExcluded && <Badge status="excluded">Previously excluded: {c.previouslyExcluded.code}</Badge>}
        </span>
      }
      description={c.duplicateWarning && <span className="text-amber-700">⚠ {c.duplicateWarning}</span>}
      actions={
        resolved ? (
          <>
            {c.resolvedEntity && <span className="text-xs">→ {c.resolvedEntity.code} {c.resolvedEntity.name}</span>}
            <Button size="xs" onClick={() => act("reopen")}>
              Reopen
            </Button>
          </>
        ) : (
          <Button
            size="xs"
            variant="ghost"
            disabled={!aiReady}
            title={aiReady ? "Re-evaluate with AI (name, definition, duplicate check)" : "AI provider not configured - edit the fields manually instead"}
            onClick={() => run("jobs.create", { operation: "new_entity_refine", clientId: client.id, mode: "selected", recordIds: [c.id], confirmed: true }, { success: "Regeneration queued" })}
          >
            <Sparkles className="h-3 w-3" /> Request regeneration
          </Button>
        )
      }
    >
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <Field label="Suggested name">
              <Input value={name} disabled={resolved} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Entity family">
              <Input value={family} disabled={resolved} onChange={(e) => setFamily(e.target.value)} />
            </Field>
          </div>
          <Field label="Definition">
            <Textarea value={definition} disabled={resolved} onChange={(e) => setDefinition(e.target.value)} className="min-h-[52px]" />
          </Field>
          <Field label="Suggested attributes">
            <TagInput value={attrs} onChange={setAttrs} />
          </Field>
          {c.reasonDistinct && <p className="text-xs text-slate-600 dark:text-slate-300">Why it may be distinct: {c.reasonDistinct}</p>}
          {c.relatedEntities.length > 0 && <p className="text-xs text-slate-500">Related existing entities: {c.relatedEntities.map((e: any) => `${e.code} ${e.name}`).join(", ")}</p>}
        </div>
        <div className="space-y-2">
          <div className="text-xs font-medium">Source prompts ({c.prompts.length})</div>
          <ul className="max-h-32 space-y-1 overflow-y-auto text-xs text-slate-600 dark:text-slate-300">
            {c.prompts.map((p: any) => (
              <li key={p.id}>
                <b>{p.code}</b> {p.text}
              </li>
            ))}
          </ul>
          {!resolved && (
            <div className="space-y-2 border-t border-slate-100 pt-2 dark:border-slate-800">
              <div className="flex flex-wrap gap-2">
                <Button size="xs" variant="success" onClick={() => act("approve_entity", { name, definition, familyName: family, attributes: attrs })}>
                  Approve as new entity
                </Button>
                <Button size="xs" variant="danger" onClick={() => act("reject")}>
                  Reject
                </Button>
                <Button size="xs" variant="ghost" onClick={() => run("candidates.edit", { clientId: client.id, candidateId: c.id, patch: { name, definition, familyName: family, attributes: attrs } }, { success: "Candidate saved" })}>
                  Save edits
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Select aria-label="Existing entity" value={target} onChange={(e) => setTarget(e.target.value)} className="h-7 flex-1 text-xs">
                  <option value="">Choose existing entity…</option>
                  {entities.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.code} {e.name}
                    </option>
                  ))}
                </Select>
                <Button size="xs" disabled={!target} onClick={() => act("map_existing", { targetEntityId: target })}>
                  Map to existing
                </Button>
                <Button size="xs" disabled={!target} onClick={() => act("approve_attribute", { targetEntityId: target, name })}>
                  Approve as attribute
                </Button>
                <Button size="xs" disabled={!target} onClick={() => act("contextual_instance", { targetEntityId: target, name })}>
                  Contextual instance
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
