"use client";
import Link from "next/link";
import { useState } from "react";
import { Plus, Upload } from "lucide-react";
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
        title="Topic Generator"
        description="Primary Entity + Attribute/Relationship + Supporting Entities + Context + User Research Intent = Candidate Topic. Broad / Medium / Narrow are research depths, not three articles. Outputs are unvalidated hypotheses for manual SERP & SEMrush validation."
        actions={
          <>
            <Button onClick={() => setImp(true)}>
              <Upload className="h-3.5 w-3.5" /> Import existing topics
            </Button>
            <Button onClick={() => setAdd(true)} disabled={!entities.length}>
              <Plus className="h-3.5 w-3.5" /> Add topic manually
            </Button>
            <Link href={`/p/${pid}/review`} className="inline-flex h-8 items-center rounded-md bg-brand-700 px-3 text-[13px] font-medium text-white hover:bg-brand-800">
              Go to Topic Review
            </Link>
          </>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Approved relationships" value={approvedRels.length} tone={approvedRels.length ? undefined : "warn"} />
        <Stat label="Active topic candidates" value={active.length} />
        <Stat label="Generic / context-specific" value={`${active.filter((t: any) => t.topicType === "generic").length} / ${active.filter((t: any) => t.topicType !== "generic").length}`} />
        <Stat label="Approved for export" value={topics.filter((t: any) => t.reviewStatus === "approved_for_export").length} tone="ok" />
        <Stat label="Outdated" value={active.filter((t: any) => t.isOutdated).length} tone={active.some((t: any) => t.isOutdated) ? "warn" : undefined} />
      </div>
      {!approvedRels.length && (
        <Notice tone="warn">
          Topic generation uses approved relationships only. Approve relationships on the <Link className="underline" href={`/p/${pid}/relationships`}>Entity Relationships</Link> page.
        </Notice>
      )}
      {!contextReady && (
        <div className="mt-2">
          <Notice tone="info">{contextSkipped ? "Context mapping is skipped: only generic topics will be generated." : "Context layer not approved: only generic topics will be generated until it is approved."}</Notice>
        </div>
      )}
      <div className="mt-4 grid gap-3 xl:grid-cols-3">
        <div className="space-y-3 xl:col-span-2">
          <AiPanel
            operation="topic_generation"
            title="Topic Hypothesis Generation"
            description="Batched over approved relationships. Every returned entity / relationship / context / prompt ID is validated; unknown or unapproved IDs are rejected. Approved topics are never modified."
            projectId={pid}
            params={params}
            modes={["missing_only", "full"]}
            disabledReason={approvedRels.length ? undefined : "No approved relationships."}
          />
          <AiPanel
            operation="prompt_topic_association"
            title="Exact Prompt-to-Topic Association"
            description="Links original prompts to candidate topics with placement suggestions (H2, H3, FAQ, ...). Prompt wording is preserved; not every prompt becomes a heading."
            projectId={pid}
            modes={["missing_only", "full"]}
            disabledReason={active.length ? undefined : "Generate topics first."}
          />
          <AiPanel
            operation="intent_routing"
            title="Preliminary Intent Routing"
            description="Re-estimates preliminary intent, journey stage and destination type for candidate (not yet approved) topics. Estimates, not validated Google intent."
            projectId={pid}
            modes={["missing_only", "selected", "full"]}
            selectedIds={selected}
            disabledReason={active.length ? undefined : "Generate topics first."}
          />
        </div>
        <Card title="Scoped regeneration" description="Regenerate by entity family or context without touching approved topics. Superseded candidates are kept (hidden) for traceability.">
          <div className="space-y-2">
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
            <p className="text-[11px] text-slate-500">The scope above also limits the &quot;Topic Hypothesis Generation&quot; job.</p>
            <Button variant="outline" disabled={!family && !ctxInst} onClick={() => setSupersede(true)}>
              Supersede non-approved candidates in scope
            </Button>
          </div>
        </Card>
      </div>
      <div className="mt-5">
        <TopicTable topics={topics.filter((t: any) => t.reviewStatus !== "superseded")} projectId={pid} prompts={prompts} stages={stages} genres={genres} onSelect={setSelected} storageKey="topics-gen" compact />
      </div>
      <ConfirmDialog
        open={supersede}
        onClose={() => setSupersede(false)}
        title="Supersede candidates in scope?"
        message="Candidate / needs-review topics in the selected scope are marked Superseded (not deleted). Approved-for-export and rejected topics are untouched. Then run Topic Hypothesis Generation (mode: full) for the same scope."
        confirmLabel="Supersede"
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
