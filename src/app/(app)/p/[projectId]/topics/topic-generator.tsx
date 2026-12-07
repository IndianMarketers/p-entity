"use client";
import Link from "next/link";
import { useState } from "react";
import { StepGuide, MoreMenu } from "@/components/step-guide";
import { Button, Card, ConfirmDialog, Dialog, Field, Input, Notice, PageHeader, Select, Stat, Textarea, humanize } from "@/components/ui";
import { AiPanel } from "@/components/ai-panel";
import { ImportWizard } from "@/components/import-wizard";
import { TopicTable } from "@/components/topic-table";
import { useAction } from "@/components/rpc";
import { DESTINATIONS, INTENTS } from "@/lib/ai/operations";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function TopicGenerator({ project, client, topics, prompts, entities, contexts, relationships, stages, genres }: any) {
  const { run, busy } = useAction();
  const [selected, setSelected] = useState<string[]>([]);
  const [family, setFamily] = useState("");
  const [ctxInst, setCtxInst] = useState("");
  const [supersede, setSupersede] = useState(false);
  const [imp, setImp] = useState(false);
  const [add, setAdd] = useState(false);
  const pid = project.id;
  const approvedRels = relationships.filter((r: any) => r.reviewStatus === "approved");
  const active = topics.filter((t: any) => !["rejected", "superseded"].includes(t.reviewStatus) && !t.mergedIntoId);
  const contextReady = !!project.contextApprovedAt;
  const contextSkipped = !!project.stageFlags?.context_mapping?.skipped;
  const families = [...new Set(entities.map((e: any) => e.familyName))].sort() as string[];
  const params: Record<string, unknown> = {};
  if (family) params.familyName = family;
  if (ctxInst) params.contextInstanceId = ctxInst;

  return (
    <>
      <PageHeader
        eyebrow={`${client.name} / ${project.name}`}
        title="Generate topics"
        actions={
          <MoreMenu
            items={[
              { label: "Add a topic by hand", disabled: !entities.length, onClick: () => setAdd(true) },
              { label: "Import existing topics (Excel/CSV)", onClick: () => setImp(true) },
            ]}
          />
        }
      />
      <StepGuide step="topics" />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Approved relationships" value={approvedRels.length} tone={approvedRels.length ? undefined : "warn"} />
        <Stat label="Topic ideas" value={active.length} hint={`${active.filter((t: any) => t.topicType === "generic").length} general · ${active.filter((t: any) => t.topicType !== "generic").length} local`} />
        <Stat label="Approved" value={topics.filter((t: any) => t.reviewStatus === "approved_for_export" && !t.mergedIntoId).length} tone="ok" />
        <Stat label="Out of date" value={active.filter((t: any) => t.isOutdated).length} tone={active.some((t: any) => t.isOutdated) ? "warn" : undefined} hint="inputs changed after generation" />
      </div>
      {!approvedRels.length && (
        <Notice tone="warn">
          Topic generation uses approved relationships only. Approve relationships on the <Link className="underline" href={`/p/${pid}/relationships`}>Entity Relationships</Link> page.
        </Notice>
      )}
      {!contextReady && (
        <div className="mt-2">
          <Notice tone="info">{contextSkipped ? "Location/context step is skipped: only general topics will be generated." : "Location/context step not approved yet: only general (non-local) topics will be generated."}</Notice>
        </div>
      )}
      <div className="mt-4 space-y-3">
        <AiPanel
          operation="topic_generation"
          title="1. Generate topic ideas"
          description="Creates broad, medium and narrow topics from your approved relationships. Approved topics are never changed."
          projectId={pid}
          params={params}
          modes={["missing_only", "full"]}
          disabledReason={approvedRels.length ? undefined : "Approve some relationships first (previous step)."}
          buttonLabel="Generate topics"
        />
        <AiPanel
          operation="prompt_topic_association"
          title="2. Link your prompts to topics (optional)"
          description="Suggests where each original question fits (H2, FAQ…). Wording is kept exactly."
          projectId={pid}
          modes={["missing_only", "full"]}
          disabledReason={active.length ? undefined : "Generate topics first."}
          buttonLabel="Link prompts"
        />
        <AiPanel
          operation="intent_routing"
          title="3. Re-check intent & page type (optional)"
          description="Re-estimates search intent, buyer stage and best page type for topics not yet approved."
          projectId={pid}
          modes={["missing_only", "selected", "full"]}
          selectedIds={selected}
          disabledReason={active.length ? undefined : "Generate topics first."}
          buttonLabel="Re-check"
        />
      </div>
      <details className="mt-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
        <summary className="cursor-pointer text-[13px] font-medium">Advanced: regenerate only part of the topics</summary>
        <p className="mt-1 text-xs text-slate-500">Pick a family or local thing. Step 1 will then only work on that part. To redo it, first replace the unapproved topics in that part (they are hidden, not deleted). Approved topics are never touched.</p>
        <Card className="mt-2 border-0" bodyClassName="p-0">
          <div className="grid gap-2 sm:grid-cols-3">
            <Field label="Entity family">
              <Select value={family} onChange={(e) => setFamily(e.target.value)}>
                <option value="">All families</option>
                {families.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </Select>
            </Field>
            <Field label="Context instance">
              <Select value={ctxInst} onChange={(e) => setCtxInst(e.target.value)}>
                <option value="">Any</option>
                {contexts.map((c: any) => (
                  <option key={c.id} value={c.id}>
                    {c.code} {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex items-end">
              <Button variant="outline" disabled={!family && !ctxInst} onClick={() => setSupersede(true)}>
                Replace unapproved topics in this part
              </Button>
            </div>
          </div>
        </Card>
      </details>
      <div className="mt-5">
        <TopicTable topics={topics.filter((t: any) => t.reviewStatus !== "superseded")} projectId={pid} prompts={prompts} stages={stages} genres={genres} onSelect={setSelected} storageKey="topics-gen" compact />
      </div>
      <ConfirmDialog
        open={supersede}
        onClose={() => setSupersede(false)}
        title="Supersede candidates in scope?"
        message="Unapproved topics in this part are hidden (kept for history, not deleted). Approved and rejected topics are untouched. Then click “Generate topics” again."
        confirmLabel="Replace"
        onConfirm={async () => void (await run("topics.supersede", { projectId: pid, familyName: family || undefined, contextInstanceId: ctxInst || undefined }, { success: (n: number) => `${n} candidates superseded` }))}
      />
      <ImportWizard open={imp} onClose={() => setImp(false)} kind="topics" action="topics.import" scope={{ projectId: pid }} />
      {add && <AddTopic projectId={pid} entities={entities} contexts={contexts} relationships={approvedRels} stages={stages} contextReady={contextReady} onClose={() => setAdd(false)} busy={busy} run={run} />}
    </>
  );
}

function AddTopic({ projectId, entities, contexts, relationships, stages, contextReady, onClose, run, busy }: any) {
  const [v, setV] = useState({ primaryEntityId: "", supportingEntityIds: [] as string[], contextInstanceIds: [] as string[], topicType: "generic", attribute: "", broadTopic: "", mediumTopic: "", narrowTopic: "", searchIntent: "informational", buyerStage: "", contentGenre: "", topicDepth: "focused", contentRole: "supporting_blog", reason: "", relationshipId: "" });
  const [sup, setSup] = useState("");
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title="Add topic hypothesis"
      footer={
        <Button
          variant="primary"
          loading={busy === "topics.create"}
          disabled={!v.primaryEntityId || !v.broadTopic || !v.mediumTopic || !v.narrowTopic}
          onClick={async () => {
            const r = await run("topics.create", { projectId, topic: { ...v, relationshipId: v.relationshipId || null } }, { success: (x: any) => (x.id ? "Topic added" : `Not added: ${x.skipped}`), key: "topics.create" });
            if (r?.id) onClose();
          }}
        >
          Add
        </Button>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Primary entity" required>
          <Select value={v.primaryEntityId} onChange={set("primaryEntityId")}>
            <option value="">Choose…</option>
            {entities.map((e: any) => (
              <option key={e.id} value={e.id}>
                {e.code} {e.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Supporting entities">
          <div className="flex gap-2">
            <Select value={sup} onChange={(e) => setSup(e.target.value)}>
              <option value="">Add…</option>
              {entities
                .filter((e: any) => e.id !== v.primaryEntityId && !v.supportingEntityIds.includes(e.id))
                .map((e: any) => (
                  <option key={e.id} value={e.id}>
                    {e.code} {e.name}
                  </option>
                ))}
            </Select>
            <Button disabled={!sup} onClick={() => (setV({ ...v, supportingEntityIds: [...v.supportingEntityIds, sup] }), setSup(""))}>
              Add
            </Button>
          </div>
          <div className="mt-1 text-xs">{v.supportingEntityIds.map((id) => entities.find((e: any) => e.id === id)?.name).join(", ")}</div>
        </Field>
        <Field label="Topic type">
          <Select value={v.topicType} onChange={set("topicType")}>
            <option value="generic">Generic</option>
            <option value="context_specific" disabled={!contextReady}>
              Context-specific{contextReady ? "" : " (approve context layer first)"}
            </option>
          </Select>
        </Field>
        <Field label="Relationship (optional)">
          <Select value={v.relationshipId} onChange={set("relationshipId")}>
            <option value="">(none)</option>
            {relationships.map((r: any) => (
              <option key={r.id} value={r.id}>
                {r.code}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Broad topic" required>
          <Input value={v.broadTopic} onChange={set("broadTopic")} />
        </Field>
        <Field label="Medium topic" required>
          <Input value={v.mediumTopic} onChange={set("mediumTopic")} />
        </Field>
        <Field label="Narrow topic" required className="sm:col-span-2">
          <Input value={v.narrowTopic} onChange={set("narrowTopic")} />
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
        <Field label="Buyer stage">
          <Select value={v.buyerStage} onChange={set("buyerStage")}>
            <option value="">-</option>
            {stages.map((s: string) => (
              <option key={s}>{s}</option>
            ))}
          </Select>
        </Field>
        <Field label="Content role">
          <Select value={v.contentRole} onChange={set("contentRole")}>
            {DESTINATIONS.map((x) => (
              <option key={x} value={x}>
                {humanize(x)}
              </option>
            ))}
          </Select>
        </Field>
        {v.topicType === "context_specific" && (
          <Field label="Context instances" className="sm:col-span-2">
            <div className="flex flex-wrap gap-2 text-xs">
              {contexts.map((c: any) => (
                <label key={c.id} className="flex items-center gap-1">
                  <input type="checkbox" checked={v.contextInstanceIds.includes(c.id)} onChange={(e) => setV({ ...v, contextInstanceIds: e.target.checked ? [...v.contextInstanceIds, c.id] : v.contextInstanceIds.filter((x) => x !== c.id) })} />
                  {c.name}
                </label>
              ))}
            </div>
          </Field>
        )}
        <Field label="Why this topic exists (customer research problem)" className="sm:col-span-2">
          <Textarea value={v.reason} onChange={set("reason")} />
        </Field>
      </div>
    </Dialog>
  );
}
