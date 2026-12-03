"use client";
import { useState } from "react";
import { Globe, Link2, Plus, Upload } from "lucide-react";
import { Badge, Button, Card, Dialog, Field, Input, Notice, PageHeader, Select, Stat, Tabs, TagInput, Textarea, humanize, Checkbox } from "@/components/ui";
import { DataTable, EditableText } from "@/components/data-table";
import { ImportWizard } from "@/components/import-wizard";
import { AiPanel } from "@/components/ai-panel";
import { useAction } from "@/components/rpc";
import { useApp } from "@/components/app-shell";

/* eslint-disable @typescript-eslint/no-explicit-any */
const APPL = ["applicable", "conditional", "not_applicable", "requires_review"];
const TYPES = ["geography", "locality", "product", "service", "persona", "occasion", "business_category", "custom"];

export function ContextView({ project, client, instances, sources, applicability }: { project: any; client: any; instances: any[]; sources: any[]; applicability: any[] }) {
  const { run, busy } = useAction();
  const { ai } = useApp();
  const [tab, setTab] = useState("applicability");
  const [imp, setImp] = useState(false);
  const [inst, setInst] = useState<any | null>(null);
  const [link, setLink] = useState<any | null>(null);
  const [srcUrl, setSrcUrl] = useState("");
  const [srcTitle, setSrcTitle] = useState("");
  const [srcText, setSrcText] = useState("");
  const [grounding, setGrounding] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const pid = project.id;
  const counts = Object.fromEntries(APPL.map((a) => [a, applicability.filter((x) => x.applicability === a).length]));
  const entOptions = applicability.map((a) => a.entity);
  const approved = !!project.contextApprovedAt;
  const skipped = !!project.stageFlags?.context_mapping?.skipped;

  return (
    <>
      <PageHeader
        eyebrow={`${client.name} / ${project.name}`}
        title="Context Mapping"
        description="Converts the generic approved entity framework into a project-specific context layer: named contextual instances (e.g. MIHAN → Employment Hub) and entity applicability. Generic entities are never duplicated or deleted. Unsourced facts stay Requires Verification."
        actions={
          <>
            <Button onClick={() => setImp(true)}>
              <Upload className="h-3.5 w-3.5" /> Import context research
            </Button>
            <Button
              variant="success"
              loading={busy === "context.approve"}
              onClick={() => run("context.approve", { projectId: pid }, { success: "Context layer approved", key: "context.approve" })}
              disabled={approved}
            >
              {approved ? `Approved ${new Date(project.contextApprovedAt).toLocaleDateString()}` : "Approve context layer"}
            </Button>
          </>
        }
      />
      {skipped && <Notice tone="info">Context mapping is skipped for this project: only generic topics can be generated.</Notice>}
      {!approved && !skipped && <Notice tone="warn">Context-specific topics require an approved context layer. Any change after approval re-opens it and marks context-specific topics as potentially outdated.</Notice>}
      <div className="my-4 grid grid-cols-2 gap-3 md:grid-cols-6">
        <Stat label="Context instances" value={instances.length} hint={`${instances.filter((i) => i.reviewStatus === "approved").length} approved`} />
        <Stat label="Applicable" value={counts.applicable} tone="ok" />
        <Stat label="Conditional" value={counts.conditional} />
        <Stat label="Not applicable" value={counts.not_applicable} tone="muted" />
        <Stat label="Requires review" value={counts.requires_review} tone={counts.requires_review ? "warn" : undefined} />
        <Stat label="Sources" value={sources.length} hint={`${sources.filter((s) => s.verificationStatus === "verified").length} verified`} />
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "applicability", label: "Entity applicability", count: applicability.length },
          { key: "instances", label: "Named context instances", count: instances.length },
          { key: "sources", label: "Sources", count: sources.length },
        ]}
      />
      <div className="mt-3">
        {tab === "applicability" && (
          <>
            <div className="mb-3">
              <AiPanel
                operation="context_applicability"
                title="Context Applicability Mapping"
                description="AI suggests Applicable / Conditional / Not Applicable / Requires Review. User-confirmed values are never overwritten; suggestions must be confirmed."
                projectId={pid}
                modes={["missing_only", "selected", "regenerate_selected", "full"]}
                selectedIds={selected}
              />
            </div>
            <DataTable
              rows={applicability}
              rowId={(r) => r.entity.id}
              storageKey="applicability"
              dense
              bulkActions={(ids, clear) => (
                <>
                  <Button size="xs" onClick={() => setSelected(ids)}>
                    Use for AI ({ids.length})
                  </Button>
                  <Button size="xs" onClick={() => run("context.confirmApplicability", { projectId: pid, entityIds: ids }, { success: "Confirmed" }).then(clear)}>
                    Confirm AI values
                  </Button>
                  {APPL.map((a) => (
                    <Button key={a} size="xs" onClick={() => run("context.setApplicability", { projectId: pid, entries: ids.map((id) => ({ entityId: id, applicability: a, reason: applicability.find((x) => x.entity.id === id)?.reason ?? "" })) }, { success: `Set ${humanize(a)}` })}>
                      {humanize(a)}
                    </Button>
                  ))}
                </>
              )}
              columns={[
                { key: "code", header: "ID", value: (r) => r.entity.code, width: 56 },
                { key: "name", header: "Generic entity", value: (r) => r.entity.name, cell: (r) => <span className="font-medium">{r.entity.name}</span> },
                { key: "family", header: "Family", value: (r) => r.entity.familyName, filter: true },
                {
                  key: "appl",
                  header: "Applicability",
                  value: (r) => r.applicability,
                  filter: true,
                  cell: (r) => (
                    <Select aria-label={`Applicability of ${r.entity.name}`} className="h-7 w-auto text-xs" value={r.applicability} onChange={(e) => run("context.setApplicability", { projectId: pid, entries: [{ entityId: r.entity.id, applicability: e.target.value, reason: r.reason }] }, { success: "Saved" })}>
                      {APPL.map((a) => (
                        <option key={a} value={a}>
                          {humanize(a)}
                        </option>
                      ))}
                    </Select>
                  ),
                },
                { key: "reason", header: "Reason", value: (r) => r.reason, width: 260, cell: (r) => <EditableText multiline value={r.reason} onSave={(v) => run("context.setApplicability", { projectId: pid, entries: [{ entityId: r.entity.id, applicability: r.applicability, reason: v }] }, { success: "Saved" })} /> },
                { key: "src", header: "Source", value: (r) => r.source, filter: true, cell: (r) => <span className="text-xs text-slate-500">{humanize(r.source)}</span> },
                { key: "rev", header: "Confirmed", value: (r) => (r.userReviewed ? "yes" : "no"), filter: true, cell: (r) => (r.userReviewed ? <Badge status="approved">User</Badge> : r.reviewed ? <Badge className="bg-violet-50 text-violet-700">AI unconfirmed</Badge> : <Badge status="requires_review" />) },
              ]}
            />
          </>
        )}
        {tab === "instances" && (
          <>
            <div className="mb-3 grid gap-3 lg:grid-cols-[1fr_auto]">
              <AiPanel
                operation="context_candidates"
                title="Context Candidate Generation"
                description={ai.grounding ? "Search grounding is available: tick to let the provider search; only returned source URLs are kept." : "No search grounding configured: the model has NOT browsed the web. Proposals are labelled Requires Verification; any URL not present in your sources is discarded."}
                projectId={pid}
                params={{ grounding: grounding && ai.grounding }}
                modes={["full", "selected"]}
              />
              <div className="flex flex-col gap-2">
                {ai.grounding && (
                  <label className="flex items-center gap-2 text-xs">
                    <Checkbox checked={grounding} onChange={setGrounding} /> Use search grounding
                  </label>
                )}
                <Button variant="primary" onClick={() => setInst({ name: "", clientEntityId: "", contextType: project.isGeographic ? "geography" : "product", attributes: [], relationship: "", applicability: "requires_review", notes: "" })}>
                  <Plus className="h-3.5 w-3.5" /> Add instance
                </Button>
              </div>
            </div>
            <DataTable
              rows={instances}
              rowId={(r) => r.id}
              storageKey="context-instances"
              bulkActions={(ids, clear) => (
                <>
                  <Button size="xs" variant="success" onClick={() => run("context.reviewInstances", { projectId: pid, ids, status: "approved" }, { success: "Approved" }).then(clear)}>
                    Approve
                  </Button>
                  <Button size="xs" variant="danger" onClick={() => run("context.reviewInstances", { projectId: pid, ids, status: "rejected" }, { success: "Rejected" }).then(clear)}>
                    Reject
                  </Button>
                  <Button size="xs" onClick={() => run("context.reviewInstances", { projectId: pid, ids, status: "pending" }, { success: "Reset" }).then(clear)}>
                    Back to pending
                  </Button>
                </>
              )}
              columns={[
                { key: "code", header: "Context ID", value: (r) => r.code, width: 60 },
                { key: "entity", header: "Generic entity", value: (r) => r.entity?.name ?? "", cell: (r) => (r.entity ? `${r.entity.code} ${r.entity.name}` : <span className="text-slate-400">unlinked</span>) },
                { key: "type", header: "Context type", value: (r) => r.contextType, filter: true, cell: (r) => humanize(r.contextType) },
                { key: "name", header: "Named contextual instance", value: (r) => r.name, cell: (r) => <span className="font-medium">{r.name}</span> },
                { key: "attrs", header: "Attributes", value: (r) => r.attributes.join("; ") },
                { key: "rel", header: "Relationship", value: (r) => r.relationship },
                { key: "appl", header: "Applicability", value: (r) => r.applicability, filter: true, cell: (r) => <Badge status={r.applicability} /> },
                {
                  key: "src",
                  header: "Sources",
                  value: (r) => r.sources.map((s: any) => s.url).join(" "),
                  cell: (r) => (
                    <div className="space-y-0.5 text-xs">
                      {r.sources.map((s: any) => (
                        <div key={s.id} className="truncate" title={s.excerpt}>
                          {s.url ? (
                            <a className="text-brand-600 underline" href={s.url} target="_blank" rel="noreferrer noopener">
                              {s.title || s.url}
                            </a>
                          ) : (
                            s.title || "text source"
                          )}
                        </div>
                      ))}
                      <Button size="xs" variant="ghost" onClick={() => setLink({ instance: r, sourceId: sources[0]?.id ?? "", excerpt: "" })} disabled={!sources.length} title={sources.length ? "Link a source" : "Add a source first"}>
                        <Link2 className="h-3 w-3" /> Link source
                      </Button>
                    </div>
                  ),
                },
                { key: "ver", header: "Verification", value: (r) => r.verificationStatus, filter: true, cell: (r) => <Badge status={r.verificationStatus} /> },
                { key: "review", header: "Review", value: (r) => r.reviewStatus, filter: true, cell: (r) => <Badge status={r.reviewStatus} /> },
                { key: "source", header: "Origin", value: (r) => r.source, hidden: true },
                { key: "notes", header: "Notes", value: (r) => r.notes, hidden: true },
                {
                  key: "edit",
                  header: "",
                  value: () => "",
                  sortable: false,
                  noSearch: true,
                  cell: (r) => (
                    <Button size="xs" variant="ghost" onClick={() => setInst({ ...r, clientEntityId: r.clientEntityId ?? "" })}>
                      Edit
                    </Button>
                  ),
                },
              ]}
            />
          </>
        )}
        {tab === "sources" && (
          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="Add verified context source" description="User-provided URLs or source text. Mark a source Verified only after checking it. Context research is separate from Google SERP extraction (not performed).">
              <div className="space-y-2">
                <Field label="Source URL">
                  <Input value={srcUrl} onChange={(e) => setSrcUrl(e.target.value)} placeholder="https://" />
                </Field>
                <Field label="Title">
                  <Input value={srcTitle} onChange={(e) => setSrcTitle(e.target.value)} />
                </Field>
                <Field label="Relevant extracted information">
                  <Textarea value={srcText} onChange={(e) => setSrcText(e.target.value)} />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    disabled={!srcUrl && !srcText}
                    onClick={async () => {
                      await run("context.addSource", { projectId: pid, url: srcUrl || undefined, title: srcTitle, text: srcText }, { success: "Source added" });
                      setSrcUrl("");
                      setSrcTitle("");
                      setSrcText("");
                    }}
                  >
                    Add source
                  </Button>
                  <Button disabled={!srcUrl} loading={busy === "context.extractSource"} onClick={() => run("context.extractSource", { projectId: pid, url: srcUrl }, { success: (r: any) => `Extracted ${r.chars} characters`, key: "context.extractSource" })}>
                    <Globe className="h-3.5 w-3.5" /> Fetch page text
                  </Button>
                </div>
              </div>
            </Card>
            <Card title="Sources" className="lg:col-span-2" bodyClassName="p-0">
              {sources.length === 0 ? (
                <p className="p-4 text-xs text-slate-500">No sources yet.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {sources.map((s) => (
                    <li key={s.id} className="px-4 py-3 text-[13px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{s.title || "(untitled)"}</span> <Badge status={s.verificationStatus} /> <Badge>{humanize(s.sourceKind)}</Badge>
                        {s.verifiedAt && <span className="text-[11px] text-slate-400">verified {new Date(s.verifiedAt).toLocaleDateString()}</span>}
                        <div className="ml-auto flex gap-1">
                          {["verified", "unverified", "disputed"].map((v) => (
                            <Button key={v} size="xs" variant={s.verificationStatus === v ? "primary" : "ghost"} onClick={() => run("context.verifySource", { projectId: pid, sourceId: s.id, status: v }, { success: `Marked ${v}` })}>
                              {humanize(v)}
                            </Button>
                          ))}
                        </div>
                      </div>
                      {s.url && (
                        <a href={s.url} target="_blank" rel="noreferrer noopener" className="block truncate text-xs text-brand-600 underline">
                          {s.url}
                        </a>
                      )}
                      <p className="mt-1 line-clamp-3 text-xs text-slate-500">{s.extractedText}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        )}
      </div>
      <Dialog
        open={!!inst}
        onClose={() => setInst(null)}
        title={inst?.id ? `Edit ${inst.code}` : "Add named context instance"}
        footer={
          <Button
            variant="primary"
            disabled={!inst?.name?.trim()}
            loading={busy === "context.upsertInstance"}
            onClick={async () => {
              const { id, clientEntityId, contextType, name, attributes, relationship, applicability, notes } = inst;
              await run("context.upsertInstance", { projectId: pid, instance: { id, clientEntityId: clientEntityId || null, contextType, name, attributes, relationship, applicability, notes } }, { success: "Saved", key: "context.upsertInstance" });
              setInst(null);
            }}
          >
            Save
          </Button>
        }
      >
        {inst && (
          <div className="space-y-3">
            <Field label="Generic entity" hint="(the instance never becomes a new generic entity)">
              <Select value={inst.clientEntityId} onChange={(e) => setInst({ ...inst, clientEntityId: e.target.value })}>
                <option value="">(not linked)</option>
                {entOptions.map((e: any) => (
                  <option key={e.id} value={e.id}>
                    {e.code} {e.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Named instance" required>
                <Input value={inst.name} onChange={(e) => setInst({ ...inst, name: e.target.value })} />
              </Field>
              <Field label="Context type">
                <Select value={inst.contextType} onChange={(e) => setInst({ ...inst, contextType: e.target.value })}>
                  {TYPES.map((t) => (
                    <option key={t} value={t}>
                      {humanize(t)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="Attributes">
              <TagInput value={inst.attributes} onChange={(v) => setInst({ ...inst, attributes: v })} />
            </Field>
            <Field label="Relationship">
              <Input value={inst.relationship} onChange={(e) => setInst({ ...inst, relationship: e.target.value })} />
            </Field>
            <Field label="Applicability">
              <Select value={inst.applicability} onChange={(e) => setInst({ ...inst, applicability: e.target.value })}>
                {APPL.map((a) => (
                  <option key={a} value={a}>
                    {humanize(a)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Notes">
              <Textarea value={inst.notes} onChange={(e) => setInst({ ...inst, notes: e.target.value })} />
            </Field>
          </div>
        )}
      </Dialog>
      <Dialog
        open={!!link}
        onClose={() => setLink(null)}
        title={`Link source to ${link?.instance?.name}`}
        footer={
          <Button
            variant="primary"
            onClick={async () => {
              await run("context.linkSource", { projectId: pid, instanceId: link.instance.id, sourceId: link.sourceId, excerpt: link.excerpt }, { success: "Source linked" });
              setLink(null);
            }}
          >
            Link
          </Button>
        }
      >
        {link && (
          <div className="space-y-3">
            <Field label="Source">
              <Select value={link.sourceId} onChange={(e) => setLink({ ...link, sourceId: e.target.value })}>
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title || s.url || "text source"} ({s.verificationStatus})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Relevant extracted information">
              <Textarea value={link.excerpt} onChange={(e) => setLink({ ...link, excerpt: e.target.value })} />
            </Field>
            <p className="text-[11px] text-slate-500">The instance becomes Verified only when a linked source is marked Verified.</p>
          </div>
        )}
      </Dialog>
      <ImportWizard open={imp} onClose={() => setImp(false)} kind="context" action="context.import" scope={{ projectId: pid }} />
    </>
  );
}
