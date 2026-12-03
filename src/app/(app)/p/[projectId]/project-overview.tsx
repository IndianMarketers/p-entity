"use client";
import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Trash2 } from "lucide-react";
import { Badge, Button, Card, Dialog, Input, KV, PageHeader, Select, Stat, cn } from "@/components/ui";
import { STEPS, STATUS_TEXT, combineStatus, nextStep, stepHref, type StepStatus } from "@/lib/steps";
import { Stepper, type StageRow } from "@/components/stepper";
import { ProjectForm, PROJECT_TYPES } from "@/components/project-form";
import { useAction } from "@/components/rpc";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function ProjectOverview({ project, client, stages, counts, pages }: { project: any; client: { id: string; name: string }; stages: StageRow[]; counts: Record<string, number>; pages: any[] }) {
  const { run, busy } = useAction();
  const [edit, setEdit] = useState(false);
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const [ptype, setPtype] = useState("city_page");
  const optional = stages.filter((s) => s.optional && s.key !== "new_entity_review");
  const byKey = Object.fromEntries(stages.map((s) => [s.key, s.status]));
  const statuses = Object.fromEntries(STEPS.map((s) => [s.key, combineStatus(s.stages.map((k) => byKey[k] ?? "not_started"))])) as Record<string, StepStatus>;
  const next = nextStep(statuses);
  const nextIdx = STEPS.indexOf(next);
  const allDone = STEPS.every((s) => ["done", "skipped"].includes(statuses[s.key]));
  return (
    <>
      <PageHeader
        eyebrow={`${client.name} / project`}
        title={project.name}
        description={
          <>
            {PROJECT_TYPES.find(([k]) => k === project.projectType)?.[1]} · <Badge>{project.isGeographic ? "Geographical" : "Non-geographical"}</Badge>
          </>
        }
        actions={<Button onClick={() => setEdit(true)}>Edit project</Button>}
      />
      <div className="mb-4 flex flex-wrap items-center gap-4 rounded-lg border border-brand-200 bg-brand-50 p-4 dark:border-slate-700 dark:bg-slate-900">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-medium text-brand-700 dark:text-brand-100">{allDone ? "All steps done" : `Continue with step ${nextIdx + 1} of ${STEPS.length}`}</div>
          <div className="text-base font-semibold">{next.label}</div>
          <div className="text-[13px] text-slate-600 dark:text-slate-300">{next.what}</div>
        </div>
        <Link href={stepHref(next, project.id, client.id)} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-brand-700 px-4 text-sm font-medium text-white hover:bg-brand-800">
          {allDone ? "Open export" : "Continue"} <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
      <Card title="Steps" description="Click any step to open it. Statuses update automatically from your work.">
        <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {STEPS.map((s, i) => {
            const st = statuses[s.key];
            return (
              <li key={s.key}>
                <Link
                  href={stepHref(s, project.id, client.id)}
                  className={cn(
                    "flex h-full flex-col rounded-md border p-2.5 hover:border-brand-300",
                    s.key === next.key && !allDone ? "border-brand-500 ring-1 ring-brand-200" : "border-slate-200 dark:border-slate-700",
                  )}
                >
                  <span className="text-[12px] font-medium">
                    {i + 1}. {s.label}
                  </span>
                  <span className="mt-0.5 text-[11px] text-slate-500">
                    {STATUS_TEXT[st]}
                    {s.optional && " · optional"}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
        <div className="mt-4 flex flex-wrap items-center gap-3 text-xs">
          <span className="font-medium text-slate-600">Don&apos;t need an optional step?</span>
          {optional.map((s) => (
            <label key={s.key} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={s.status === "skipped"}
                onChange={(e) => run("project.stageFlag", { projectId: project.id, stage: s.key, skipped: e.target.checked }, { success: e.target.checked ? `${s.label} skipped` : `${s.label} re-enabled` })}
              />
              Skip {s.label}
            </label>
          ))}
        </div>
        <details className="mt-3 text-xs text-slate-500">
          <summary className="cursor-pointer">Detailed workflow status (12 internal stages)</summary>
          <div className="mt-2">
            <Stepper stages={stages} projectId={project.id} clientId={client.id} />
          </div>
        </details>
      </Card>
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Stat label="Approved entities" value={counts.approvedEntities} />
        <Stat label="Weighted entities" value={counts.weightedEntities} />
        <Stat label="Prompts" value={counts.importedPrompts} hint="descriptive only" />
        <Stat label="Context instances" value={counts.contextInstances} />
        <Stat label="Relationships" value={counts.relationships} />
        <Stat label="Topic candidates" value={counts.activeTopics} />
        <Stat label="Approved for validation" value={counts.approvedForExport} />
        <Stat label="Pending reviews" value={counts.pendingEntityReviews + counts.newEntityCandidates + counts.pendingClusters} tone="warn" />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Project context">
          <KV
            items={[
              ["Country", project.country],
              ["State", project.state],
              ["City / destination", project.city],
              ["Locality", project.locality],
              ["Product category", project.productCategory],
              ["Service category", project.serviceCategory],
              ["Audience", project.audienceType],
              ["Use case", project.useCase],
              ["Business priorities", project.businessPriorities],
              ["Description", project.description],
            ]}
          />
        </Card>
        <Card title="Target / commercial destination pages" description="Only provided or verified URLs are used for topic routing.">
          <ul className="mb-3 space-y-1 text-[13px]">
            {pages.map((p) => (
              <li key={p.id} className="flex items-center gap-2">
                <a href={p.url} target="_blank" rel="noreferrer noopener" className="truncate text-brand-700 hover:underline dark:text-brand-100">
                  {p.url}
                </a>
                <Badge>{p.pageType.replace(/_/g, " ")}</Badge>
                {p.isPrimary && <Badge status="approved">primary</Badge>}
                <Button size="xs" variant="ghost" aria-label="Remove page" className="ml-auto" onClick={() => run("project.removeTargetPage", { projectId: project.id, pageId: p.id }, { success: "Removed" })}>
                  <Trash2 className="h-3 w-3" />
                </Button>
              </li>
            ))}
          </ul>
          <div className="grid gap-2 sm:grid-cols-[1fr_140px_140px_auto]">
            <Input placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />
            <Input placeholder="Label" value={label} onChange={(e) => setLabel(e.target.value)} />
            <Select value={ptype} onChange={(e) => setPtype(e.target.value)}>
              {["city_page", "project_page", "outlet_page", "product_page", "service_page", "category_page", "other"].map((x) => (
                <option key={x} value={x}>
                  {x.replace(/_/g, " ")}
                </option>
              ))}
            </Select>
            <Button
              variant="primary"
              disabled={!url}
              onClick={async () => {
                await run("project.addTargetPage", { projectId: project.id, url, label, pageType: ptype }, { success: "Page added" });
                setUrl("");
                setLabel("");
              }}
            >
              Add
            </Button>
          </div>
        </Card>
      </div>
      <Dialog open={edit} onClose={() => setEdit(false)} title="Edit project" wide>
        <ProjectForm
          initial={project}
          submitLabel="Save"
          busy={!!busy}
          onSubmit={async (v) => {
            await run("project.update", { projectId: project.id, data: v }, { success: "Project updated" });
            setEdit(false);
          }}
        />
      </Dialog>
    </>
  );
}
