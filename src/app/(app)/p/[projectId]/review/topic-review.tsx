"use client";
import { useState } from "react";
import { Download, GitMerge } from "lucide-react";
import { Badge, Button, Card, Dialog, Field, Input, Notice, PageHeader, Select, Stat, Tabs, humanize } from "@/components/ui";
import { AiPanel } from "@/components/ai-panel";
import { TopicTable } from "@/components/topic-table";
import { useAction } from "@/components/rpc";
import { useApp } from "@/components/app-shell";
import { StepGuide } from "@/components/step-guide";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function TopicReview({ initialTab, project, client, topics, prompts, stages, genres, clusters }: any) {
  const { run, busy } = useAction();
  const { ai } = useApp();
  const [tab, setTab] = useState(initialTab);
  const [showInactive, setShowInactive] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all_active");
  const pid = project.id;
  const pending = clusters.filter((c: any) => c.status === "pending");
  let rows = showInactive ? topics : topics.filter((t: any) => t.reviewStatus !== "superseded");
  if (statusFilter === "all_active") rows = rows.filter((t: any) => !t.mergedIntoId || showInactive);
  else rows = rows.filter((t: any) => t.reviewStatus === statusFilter);

  return (
    <>
      <PageHeader
        eyebrow={`${client.name} / ${project.name}`}
        title="Review & approve"
        actions={
          <a href={`/api/export?type=workbook&projectId=${pid}`} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-brand-700 px-3 text-[13px] font-medium text-white hover:bg-brand-800">
            <Download className="h-3.5 w-3.5" /> Export workbook
          </a>
        }
      />
      <StepGuide step="review" />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Topic ideas" value={topics.filter((t: any) => !["rejected", "superseded"].includes(t.reviewStatus) && !t.mergedIntoId).length} />
        <Stat label="Approved" value={topics.filter((t: any) => t.reviewStatus === "approved_for_export" && !t.mergedIntoId).length} tone="ok" />
        <Stat label="Rejected" value={topics.filter((t: any) => t.reviewStatus === "rejected").length} tone="muted" />
        <Stat label="Similar groups to check" value={pending.length} tone={pending.length ? "warn" : undefined} />
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "final", label: "All topics" },
          { key: "consolidation", label: "Similar topics", count: pending.length },
        ]}
      />
      <div className="mt-3">
        {tab === "final" ? (
          <>
            <div className="mb-3">
              <AiPanel
                operation="topic_quality"
                title="AI quality check"
                description="A strict second opinion on every topic: flags weak, off-brief, too-broad or wrongly linked topics with a reason (Notes column) and moves them to “Needs review”. Approved topics keep their status."
                projectId={pid}
                modes={["missing_only", "full"]}
                buttonLabel="Check quality"
                resultHint="Filter by “Needs review” and read the Notes column."
              />
            </div>
            <div className="mb-2 flex flex-wrap items-center gap-3 text-xs">
              <Select aria-label="Review status filter" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-7 w-auto text-xs">
                <option value="all_active">All (excluding merged originals)</option>
                <option value="candidate">Candidates</option>
                <option value="needs_review">Needs review</option>
                <option value="approved_for_export">Approved for export</option>
                <option value="rejected">Rejected</option>
                <option value="superseded">Superseded</option>
              </Select>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show superseded &amp; merged originals (lineage)
              </label>
            </div>
            <TopicTable topics={rows} projectId={pid} prompts={prompts} stages={stages} genres={genres} storageKey="topics-review" />
          </>
        ) : (
          <Consolidation pid={pid} clusters={clusters} topics={topics} run={run} busy={busy} aiEmb={ai.embeddings && ai.configured} />
        )}
      </div>
    </>
  );
}

function Consolidation({ pid, clusters, topics, run, busy, aiEmb }: any) {
  const [filter, setFilter] = useState("pending");
  const [merge, setMerge] = useState<any | null>(null);
  const [rel, setRel] = useState<{ c: any; action: "make_child" | "mark_section" } | null>(null);
  const list = clusters.filter((c: any) => (filter === "all" ? true : c.status === filter));
  const tById = new Map(topics.map((t: any) => [t.id, t]));
  return (
    <div className="space-y-3">
      <AiPanel
        operation="topic_duplicates"
        title="AI duplicate check (recommended)"
        description="Reads every topic and groups the ones that ask the same question in different words - the kind wording checks miss. Nothing is merged until you decide below."
        projectId={pid}
        modes={["full"]}
        buttonLabel="Check for duplicates"
        resultHint="New groups are listed below - merge, keep both or make a sub-topic."
      />
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title="1. Find similar topics" description={`Compares wording, entities and location names${aiEmb ? " (plus AI embeddings)" : ""}. Nothing is merged automatically.`}>
          <Button variant="primary" loading={busy === "consolidation.compute"} onClick={() => run("consolidation.compute", { projectId: pid }, { success: (r: any) => `${r.clustersCreated} new group(s) found. ${r.note ?? ""}`, key: "consolidation.compute" })}>
            Find similar topics
          </Button>
        </Card>
        <AiPanel operation="topic_consolidation" title="2. Ask AI to explain each group (optional)" description="Says whether a group is a duplicate, a sub-topic or actually different." projectId={pid} modes={["missing_only", "full"]} disabledReason={clusters.some((c: any) => c.status === "pending") ? undefined : "No groups to check yet."} buttonLabel="Explain" />
      </div>
      <div className="flex items-center gap-2">
        <Select value={filter} onChange={(e) => setFilter(e.target.value)} className="w-auto">
          <option value="pending">Pending</option>
          <option value="resolved">Resolved</option>
          <option value="all">All</option>
        </Select>
        <span className="text-xs text-slate-500">{list.length} groups</span>
      </div>
      {list.length === 0 && <Notice tone="info">No groups in this view.</Notice>}
      {list.map((c: any) => (
        <Card
          key={c.id}
          title={
            <span className="flex flex-wrap items-center gap-2">
              {c.code} <Badge status={c.status === "pending" ? "requires_review" : "completed"}>{humanize(c.status)}</Badge> <Badge>{humanize(c.kind)}</Badge>
              <span className="text-xs font-normal text-slate-500">
                {c.method} · similarity {c.similarity.toFixed(2)}
              </span>
              {c.resolution && <span className="text-xs font-normal">decision: {humanize(c.resolution)} {c.resultTopicCode && `→ ${c.resultTopicCode}`}</span>}
            </span>
          }
          description={c.reasoning}
          actions={
            c.status === "pending" ? (
              <>
                <Button size="xs" onClick={() => run("consolidation.resolve", { projectId: pid, clusterId: c.id, action: "keep_both" }, { success: "Kept as separate candidates" })}>
                  Keep both
                </Button>
                <Button size="xs" variant="primary" onClick={() => setMerge({ c, narrow: String(c.proposedTopic?.narrowTopic ?? c.members[0]?.narrowTopic ?? ""), medium: String(c.proposedTopic?.mediumTopic ?? c.members[0]?.mediumTopic ?? ""), base: c.members[0]?.id })}>
                  <GitMerge className="h-3 w-3" /> Merge…
                </Button>
                <Button size="xs" onClick={() => setRel({ c, action: "make_child" })}>
                  Make child…
                </Button>
                <Button size="xs" onClick={() => setRel({ c, action: "mark_section" })}>
                  Mark as section…
                </Button>
                <Button size="xs" onClick={() => run("consolidation.resolve", { projectId: pid, clusterId: c.id, action: "requires_serp" }, { success: "Flagged for manual SERP validation" })}>
                  Needs manual SERP check
                </Button>
              </>
            ) : (
              <Button size="xs" variant="ghost" onClick={() => run("consolidation.resolve", { projectId: pid, clusterId: c.id, action: "reopen" }, { success: "Reopened" })}>
                Reopen
              </Button>
            )
          }
        >
          <ul className="space-y-1.5">
            {c.members.map((m: any) => {
              const t: any = tById.get(m.id);
              return (
                <li key={m.id} className="flex flex-wrap items-center gap-2 text-[13px]">
                  <b>{m.code}</b> {m.narrowTopic} <Badge>{m.topicType === "generic" ? "Generic" : "Context-specific"}</Badge> <Badge status={m.reviewStatus} />
                  <span className="text-[11px] text-slate-400">{t?.supporting?.length !== undefined ? `${t.entityCount} entities` : ""}</span>
                  {c.status === "pending" && (
                    <Button size="xs" variant="ghost" className="ml-auto" onClick={() => run("consolidation.resolve", { projectId: pid, clusterId: c.id, action: "reject_member", topicId: m.id }, { success: `${m.code} rejected` })}>
                      Reject this candidate
                    </Button>
                  )}
                  {m.reviewStatus === "rejected" && (
                    <Button size="xs" variant="ghost" className="ml-auto" onClick={() => run("topics.restore", { projectId: pid, id: m.id }, { success: "Restored" })}>
                      Restore
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
      <Dialog
        open={!!merge}
        onClose={() => setMerge(null)}
        title="Merge candidates into a consolidated topic"
        description="Creates a new versioned consolidated topic that unions entities, prompts, contexts and target pages. Originals are kept (status Merged) with lineage."
        footer={
          <Button
            variant="primary"
            loading={busy === "consolidation.resolve"}
            onClick={async () => {
              await run("consolidation.resolve", { projectId: pid, clusterId: merge.c.id, action: "merge", topicId: merge.base, narrowTopic: merge.narrow, mediumTopic: merge.medium }, { success: "Consolidated topic created", key: "consolidation.resolve" });
              setMerge(null);
            }}
          >
            Merge
          </Button>
        }
      >
        {merge && (
          <div className="space-y-3">
            <Field label="Base topic (primary entity & fields)">
              <Select value={merge.base} onChange={(e) => setMerge({ ...merge, base: e.target.value })}>
                {merge.c.members.map((m: any) => (
                  <option key={m.id} value={m.id}>
                    {m.code} {m.narrowTopic}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Consolidated medium topic">
              <Input value={merge.medium} onChange={(e) => setMerge({ ...merge, medium: e.target.value })} />
            </Field>
            <Field label="Consolidated narrow topic">
              <Input value={merge.narrow} onChange={(e) => setMerge({ ...merge, narrow: e.target.value })} />
            </Field>
          </div>
        )}
      </Dialog>
      {rel && <RelDialog rel={rel} pid={pid} onClose={() => setRel(null)} run={run} />}
    </div>
  );
}

function RelDialog({ rel, pid, onClose, run }: any) {
  const [parent, setParent] = useState(rel.c.proposedTopic?.parentTopicId ?? rel.c.members[0]?.id);
  const [child, setChild] = useState(rel.c.members.find((m: any) => m.id !== parent)?.id ?? rel.c.members[1]?.id);
  return (
    <Dialog
      open
      onClose={onClose}
      title={rel.action === "make_child" ? "Make one topic a child of another" : "Mark one topic as a section of another"}
      footer={
        <Button
          variant="primary"
          disabled={!parent || !child || parent === child}
          onClick={async () => {
            await run("consolidation.resolve", { projectId: pid, clusterId: rel.c.id, action: rel.action, parentId: parent, childId: child }, { success: "Saved" });
            onClose();
          }}
        >
          Save
        </Button>
      }
    >
      <div className="space-y-3">
        <Field label={rel.action === "make_child" ? "Parent topic" : "Main topic"}>
          <Select value={parent} onChange={(e) => setParent(e.target.value)}>
            {rel.c.members.map((m: any) => (
              <option key={m.id} value={m.id}>
                {m.code} {m.narrowTopic}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={rel.action === "make_child" ? "Child topic" : "Becomes a section"}>
          <Select value={child} onChange={(e) => setChild(e.target.value)}>
            {rel.c.members.map((m: any) => (
              <option key={m.id} value={m.id}>
                {m.code} {m.narrowTopic}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Dialog>
  );
}
