"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { History, Merge } from "lucide-react";
import { StepGuide, MoreMenu } from "@/components/step-guide";
import { Badge, Button, Card, Checkbox, ConfirmDialog, Dialog, Field, Input, Notice, PageHeader, Select, Stat, Tabs, TagInput, Textarea, humanize } from "@/components/ui";
import { DataTable, EditableText } from "@/components/data-table";
import { ImportWizard } from "@/components/import-wizard";
import { AiPanel } from "@/components/ai-panel";
import { useAction, rpc } from "@/components/rpc";

/* eslint-disable @typescript-eslint/no-explicit-any */
type E = any;

export function EntityMaster({ client, project, entities, suggestions, reconcile }: { client: any; project: { id: string; name: string }; entities: E[]; suggestions: any[]; reconcile: any }) {
  const { run, busy } = useAction();
  const router = useRouter();
  const [tab, setTab] = useState("entities");
  const [statusAction, setStatusAction] = useState<{ ids: string[]; action: "approve" | "exclude" | "restore" | "reset_pending" } | null>(null);
  const [merge, setMerge] = useState<string[] | null>(null);
  const [keepId, setKeepId] = useState("");
  const [mergeReason, setMergeReason] = useState("");
  const [history, setHistory] = useState<{ entity: E; rows: any[] } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [imp, setImp] = useState<"approved_entities" | "exclusions" | null>(null);
  const [n, setN] = useState({ name: "", familyName: "", definition: "", attributes: [] as string[], isAudienceConcept: false });
  const [selected, setSelected] = useState<string[]>([]);
  const cid = client.id;
  const families = [...new Set(entities.map((e) => e.familyName))].sort();
  const edit = (id: string, patch: Record<string, unknown>) => run("entities.edit", { clientId: cid, entityId: id, patch, reason: "Inline edit" }, { success: "Saved" });
  const pendingAttrs = entities.flatMap((e) => e.pendingAttributes.map((a: any) => ({ ...a, entity: e })));
  const pendingSugg = suggestions.filter((s) => s.status === "pending");
  const counts = reconcile.counts;
  const byId = new Map(entities.map((e) => [e.id, e]));

  return (
    <>
      <PageHeader
        eyebrow={`${client.name} · shared by all ${client.name} projects`}
        title="Entities"
        actions={
          <>
            <MoreMenu
              items={[
                { label: "Add an entity", onClick: () => setAddOpen(true) },
                { label: "Get entities from a library", hint: "Copies a published industry library into this client", onClick: () => router.push(`/clients/${cid}?tab=entityset`) },
                { label: "Import approved list (Excel/CSV)", onClick: () => setImp("approved_entities") },
                { label: "Import exclusion list (Excel/CSV)", onClick: () => setImp("exclusions") },
              ]}
            />
            <Button variant="success" loading={busy === "entities.approveSet"} onClick={() => run("entities.approveSet", { clientId: cid }, { success: "Entity set approved", key: "entities.approveSet" })} disabled={client.entitySetStatus === "approved" && !counts.pending}>
              {client.entitySetStatus === "approved" ? "Entity set approved" : "Approve entity set"}
            </Button>
          </>
        }
      />
      <StepGuide step="entities" />
      <div className="mb-2 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Entities" value={counts.clientTotal} />
        <Stat label="Approved" value={counts.approved} tone="ok" />
        <Stat label="Waiting for review" value={counts.pending} tone={counts.pending ? "warn" : undefined} />
        <Stat label="Excluded" value={counts.excluded} />
      </div>
      <details className="mb-3 text-[11px] text-slate-500">
        <summary className="cursor-pointer">More numbers</summary>
        <p className="mt-1">
          In the source library: {counts.masterCount ?? "n/a"} · merged: {counts.merged} · added by you / prompts: {counts.added} · unique excluded IDs: {counts.uniqueExcludedIds} · entity set: {client.entitySetStatus === "approved" ? "approved" : "not approved yet"}
        </p>
      </details>
      {reconcile.discrepancies.map((d: string, i: number) => (
        <div key={i} className="mb-2">
          <Notice tone="warn">{d}</Notice>
        </div>
      ))}
      {entities.length === 0 && (
        <div className="mb-3 space-y-2">
          <AiPanel
            operation="client_entities"
            title="Generate all entities with AI"
            description={`Builds the full list from ${client.name}'s business profile and the ${project.name} project. Everything arrives as “waiting for review”.`}
            clientId={cid}
            projectId={project.id}
            modes={["full"]}
            resultHint="They are in the Entities table below, waiting for review."
          />
          <p className="text-[11px] text-slate-500">
            Or <Link className="underline" href={`/clients/${cid}?tab=entityset`}>copy them from an industry library</Link>, or use More → import / add.
          </p>
        </div>
      )}
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "entities", label: "Entities", count: entities.length },
          { key: "attributes", label: "Suggested attributes", count: pendingAttrs.length },
          { key: "suggestions", label: "Suggested merges", count: pendingSugg.length },
          { key: "ai", label: "AI helpers" },
        ]}
      />
      <div className="mt-3">
        {tab === "entities" && (
          <DataTable
            rows={entities}
            rowId={(r) => r.id}
            storageKey="client-entities"
            rowClassName={(r) => (r.status === "excluded" || r.status === "merged" ? "opacity-60" : "")}
            bulkActions={(ids, clear) => (
              <>
                <Button size="xs" variant="success" onClick={() => setStatusAction({ ids, action: "approve" })}>
                  Approve
                </Button>
                <Button size="xs" variant="danger" onClick={() => setStatusAction({ ids, action: "exclude" })}>
                  Exclude
                </Button>
                <Button size="xs" onClick={() => setStatusAction({ ids, action: "restore" })}>
                  Restore
                </Button>
                <Button size="xs" onClick={() => setStatusAction({ ids, action: "reset_pending" })}>
                  Return to review
                </Button>
                <Button
                  size="xs"
                  disabled={ids.length < 2}
                  onClick={() => {
                    setMerge(ids);
                    setKeepId(ids[0]);
                    clear();
                  }}
                >
                  <Merge className="h-3 w-3" /> Merge…
                </Button>
              </>
            )}
            onSelectionChange={setSelected}
            columns={[
              { key: "code", header: "ID", value: (r) => r.code, width: 60 },
              {
                key: "name",
                header: "Entity",
                value: (r) => r.name,
                width: 170,
                cell: (r) => (
                  <div>
                    <EditableText value={r.name} onSave={(v) => edit(r.id, { name: v })} />
                    {r.duplicateNameWarning && <Badge status="requires_review">Duplicate name</Badge>}
                    {r.isAudienceConcept && <Badge>Audience concept</Badge>}
                  </div>
                ),
              },
              { key: "family", header: "Family", value: (r) => r.familyName, filter: true, cell: (r) => <EditableText value={r.familyName} onSave={(v) => edit(r.id, { familyName: v })} /> },
              { key: "definition", header: "Definition", value: (r) => r.definition, width: 260, cell: (r) => <EditableText multiline value={r.definition} onSave={(v) => edit(r.id, { definition: v })} placeholder="Add definition" /> },
              {
                key: "attributes",
                header: "Attributes",
                value: (r) => r.attributes.join("; "),
                width: 180,
                cell: (r) => <EditableText value={r.attributes.join("; ")} onSave={(v) => edit(r.id, { attributes: v.split(/[;,]/).map((x) => x.trim()).filter(Boolean) })} placeholder="Add attributes" />,
              },
              { key: "aliases", header: "Aliases", value: (r) => r.aliases.join("; "), hidden: true, cell: (r) => <EditableText value={r.aliases.join("; ")} onSave={(v) => edit(r.id, { aliases: v.split(/[;,]/).map((x) => x.trim()).filter(Boolean) })} /> },
              { key: "status", header: "Status", value: (r) => r.status, filter: true, cell: (r) => <Badge status={r.status}>{humanize(r.status)}{r.mergedIntoCode ? ` → ${r.mergedIntoCode}` : ""}</Badge> },
              { key: "level", header: "Level", value: (r) => r.level, hidden: true, filter: true },
              {
                key: "criticality",
                header: "Criticality (optional)",
                value: (r) => r.criticality,
                hidden: true,
                cell: (r) => (
                  <Select aria-label="Criticality" className="h-7 w-auto text-xs" value={r.criticality} onChange={(e) => edit(r.id, { criticality: e.target.value })}>
                    {["not_assessed", "critical", "important", "supporting"].map((x) => (
                      <option key={x} value={x}>
                        {humanize(x)}
                      </option>
                    ))}
                  </Select>
                ),
              },
              { key: "source", header: "Source", value: (r) => r.source, filter: true, cell: (r) => <span className="text-xs text-slate-500">{humanize(r.source)}</span> },
              { key: "ref", header: "Original ID", value: (r) => r.originalRef, hidden: true },
              { key: "version", header: "Ver.", value: (r) => r.version, hidden: true },
              {
                key: "hist",
                header: "History",
                value: () => "",
                sortable: false,
                noSearch: true,
                cell: (r) => (
                  <Button size="xs" variant="ghost" aria-label={`History of ${r.name}`} onClick={async () => setHistory({ entity: r, rows: await rpc("entities.history", { clientId: cid, entityId: r.id }) })}>
                    <History className="h-3.5 w-3.5" />
                  </Button>
                ),
              },
            ]}
          />
        )}
        {tab === "attributes" && (
          <Card title="AI-proposed attributes awaiting review" description="Attributes describe an entity; they are not entities by default.">
            {pendingAttrs.length === 0 ? (
              <p className="text-xs text-slate-500">Nothing pending.</p>
            ) : (
              <table className="w-full text-left text-[13px]">
                <tbody>
                  {pendingAttrs.map((a: any) => (
                    <tr key={a.id} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="py-1.5">
                        {a.entity.code} {a.entity.name}
                      </td>
                      <td className="font-medium">{a.name}</td>
                      <td className="text-xs text-slate-500">{a.description}</td>
                      <td className="text-right whitespace-nowrap">
                        <Button size="xs" variant="success" onClick={() => run("entities.reviewAttribute", { clientId: cid, attributeId: a.id, decision: "approve" }, { success: "Attribute approved" })}>
                          Approve
                        </Button>{" "}
                        <Button size="xs" onClick={() => run("entities.reviewAttribute", { clientId: cid, attributeId: a.id, decision: "reject" }, { success: "Rejected" })}>
                          Reject
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        )}
        {tab === "suggestions" && (
          <Card title="Consolidation / removal suggestions" description="Shown with affected original IDs and reasoning. Nothing changes until you accept.">
            {suggestions.length === 0 ? (
              <p className="text-xs text-slate-500">No suggestions. Run "Entity Deduplication Suggestions" in AI assistance.</p>
            ) : (
              <ul className="space-y-2">
                {suggestions.map((sg) => (
                  <li key={sg.id} className="rounded-md border border-slate-200 p-3 text-[13px] dark:border-slate-700">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge status={sg.status} /> <b>{humanize(sg.kind)}</b>
                      <span>{sg.affectedEntityIds.map((id: string) => `${byId.get(id)?.code ?? "?"} ${byId.get(id)?.name ?? ""}`).join(" + ")}</span>
                      {sg.proposed?.name && <span className="text-slate-500">→ {sg.proposed.name}</span>}
                      <span className="text-[11px] text-slate-400">source: {humanize(sg.source)}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{sg.reasoning}</p>
                    {sg.status === "pending" && (
                      <div className="mt-2 flex gap-2">
                        <Button size="xs" variant="success" onClick={() => run("entities.resolveSuggestion", { clientId: cid, suggestionId: sg.id, decision: "accept" }, { success: "Suggestion applied" })}>
                          Accept
                        </Button>
                        <Button size="xs" onClick={() => run("entities.resolveSuggestion", { clientId: cid, suggestionId: sg.id, decision: "reject" }, { success: "Suggestion rejected" })}>
                          Reject
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        {tab === "ai" && (
          <div className="grid gap-3 lg:grid-cols-2">
            <AiPanel operation="client_entities" title="Find missing entities" description={`Checks ${client.name}'s business profile and the ${project.name} project for concepts not in the list yet. Only adds new ones, for your review.`} clientId={cid} projectId={project.id} modes={["full"]} buttonLabel="Find" resultHint="New ones are in the Entities tab, waiting for review." />
            <AiPanel operation="attribute_generation" title="Suggest attributes" description="Adds suggested attributes (size, price…) for you to approve in “Suggested attributes”." clientId={cid} modes={["missing_only", "full", "selected"]} selectedIds={selected} buttonLabel="Suggest" resultHint="Open the “Suggested attributes” tab to approve or reject them." />
            <AiPanel operation="entity_dedup" title="Find duplicates" description="Suggests merges or removals. Nothing changes until you accept in “Suggested merges”." clientId={cid} modes={["full"]} buttonLabel="Check" resultHint="Open the “Suggested merges” tab to accept or reject them." />
          </div>
        )}
      </div>

      <ConfirmDialog
        open={!!statusAction}
        onClose={() => setStatusAction(null)}
        destructive={statusAction?.action === "exclude"}
        title={`${humanize(statusAction?.action ?? "")} ${statusAction?.ids.length} entities?`}
        message={
          statusAction?.action === "exclude"
            ? "Excluded entities stay in the master library and in this client's history, and can be restored later."
            : statusAction?.action === "restore"
              ? "Restored entities return to Pending review."
              : "Every change is recorded in the entity revision history."
        }
        requireReason={statusAction?.action === "exclude"}
        confirmLabel={humanize(statusAction?.action ?? "Confirm")}
        onConfirm={async (reason) => void (await run("entities.setStatus", { clientId: cid, ids: statusAction!.ids, action: statusAction!.action, reason }, { success: "Updated" }))}
      />
      <Dialog
        open={!!merge}
        onClose={() => setMerge(null)}
        title="Merge duplicate entities"
        description="Merged entities are kept (status Merged) with a pointer to the kept entity; attributes, aliases and prompt mappings are carried over."
        footer={
          <Button
            variant="primary"
            disabled={!mergeReason.trim()}
            loading={busy === "entities.merge"}
            onClick={async () => {
              await run("entities.merge", { clientId: cid, keepId, mergeIds: merge, reason: mergeReason }, { success: "Merged", key: "entities.merge" });
              setMerge(null);
              setMergeReason("");
            }}
          >
            Merge
          </Button>
        }
      >
        <Field label="Keep this entity">
          <Select value={keepId} onChange={(e) => setKeepId(e.target.value)}>
            {merge?.map((id) => (
              <option key={id} value={id}>
                {byId.get(id)?.code} {byId.get(id)?.name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="mt-2 text-xs text-slate-500">
          Will be merged:{" "}
          {merge
            ?.filter((x) => x !== keepId)
            .map((id) => `${byId.get(id)?.code} ${byId.get(id)?.name}`)
            .join(", ")}
        </div>
        <Field label="Reason" required className="mt-3">
          <Textarea value={mergeReason} onChange={(e) => setMergeReason(e.target.value)} />
        </Field>
      </Dialog>
      <Dialog open={!!history} onClose={() => setHistory(null)} title={`Revision history - ${history?.entity.code} ${history?.entity.name}`} wide>
        <ol className="space-y-2">
          {history?.rows.map((h) => (
            <li key={h.id} className="rounded-md border border-slate-200 p-2.5 text-xs dark:border-slate-700">
              <div className="flex flex-wrap gap-2">
                <Badge>{humanize(h.action)}</Badge> <span>v{h.version}</span> <span className="text-slate-400">{new Date(h.createdAt).toLocaleString()}</span>
              </div>
              {h.reason && <div className="mt-1 text-slate-600 dark:text-slate-300">Reason: {h.reason}</div>}
              <div className="mt-1 text-slate-500">
                {h.snapshot.name} · {h.snapshot.familyName} · {h.snapshot.status} · attributes: {(h.snapshot.attributes ?? []).join(", ")}
              </div>
            </li>
          ))}
        </ol>
      </Dialog>
      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add client entity"
        description="Added as Pending review; it must be approved and weighted before it is used in topics."
        footer={
          <Button
            variant="primary"
            disabled={!n.name.trim()}
            loading={busy === "entities.add"}
            onClick={async () => {
              await run("entities.add", { clientId: cid, ...n }, { success: (r: { duplicateWarning: string }) => r.duplicateWarning || "Entity added", key: "entities.add" });
              setAddOpen(false);
              setN({ name: "", familyName: "", definition: "", attributes: [], isAudienceConcept: false });
            }}
          >
            Add entity
          </Button>
        }
      >
        <div className="space-y-3">
          <Field label="Name" required>
            <Input value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} />
          </Field>
          <Field label="Family">
            <Input list="client-fams" value={n.familyName} onChange={(e) => setN({ ...n, familyName: e.target.value })} />
            <datalist id="client-fams">
              {families.map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>
          </Field>
          <Field label="Definition">
            <Textarea value={n.definition} onChange={(e) => setN({ ...n, definition: e.target.value })} />
          </Field>
          <Field label="Attributes">
            <TagInput value={n.attributes} onChange={(v) => setN({ ...n, attributes: v })} />
          </Field>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox checked={n.isAudienceConcept} onChange={(v) => setN({ ...n, isAudienceConcept: v })} /> Audience / persona concept
          </label>
        </div>
      </Dialog>
      {imp && <ImportWizard open onClose={() => setImp(null)} kind={imp} action={imp === "exclusions" ? "entities.importExclusions" : "entities.importApproved"} scope={{ clientId: cid }} />}
      <p className="mt-3 text-[11px] text-slate-400">Project context: {project.name}. Entity set changes apply to every project of {client.name}.</p>
    </>
  );
}
