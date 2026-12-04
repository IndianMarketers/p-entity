"use client";
import Link from "next/link";
import { Card, Notice, PageHeader, Progress, Stat } from "@/components/ui";
import { Donut, HBar, StackedFamily, VBar } from "@/components/charts";

/* eslint-disable @typescript-eslint/no-explicit-any */
function Cov({ label, c, definition }: { label: string; c: { value: number; numerator: number; denominator: number }; definition: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-baseline justify-between">
        <div className="text-xs font-semibold">{label}</div>
        <div className="text-lg font-semibold tabular-nums">{c.value}%</div>
      </div>
      <div className="my-2">
        <Progress value={c.value} />
      </div>
      <div className="text-[11px] text-slate-500">
        {c.numerator} / {c.denominator} · {definition}
      </div>
    </div>
  );
}

export function CoverageView({ project, client, counts, coverage, charts }: { project: any; client: any; counts: Record<string, number>; coverage: any; charts: any }) {
  return (
    <>
      <PageHeader
        eyebrow={`${client.name} / ${project.name}`}
        title="Coverage dashboard"
        description="How complete the research is. These are planning numbers, not SEO results (no search volume, traffic or rankings)."
        actions={
          <Link href={`/p/${project.id}/exports`} className="inline-flex h-8 items-center rounded-md bg-brand-700 px-3 text-[13px] font-medium text-white hover:bg-brand-800">
            Download Excel workbook
          </Link>
        }
      />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Cov label="Entity mapping coverage" c={coverage.entityMapping} definition="approved entities with completed variable mapping ÷ approved entities" />
        <Cov label="Context applicability review coverage" c={coverage.contextApplicabilityReview} definition="entities with reviewed applicability ÷ approved entities" />
        <Cov label="Topic coverage (primary)" c={coverage.topicPrimary} definition="applicable approved entities leading ≥1 non-rejected topic ÷ applicable approved entities" />
        <Cov label="Topic coverage (primary or supporting)" c={coverage.topicAny} definition={`same, counting supporting roles (${coverage.supportingOnly} supporting-only)`} />
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <Cov label="Prompt mapping coverage" c={coverage.promptMapping} definition="successfully mapped ÷ identifiable prompts" />
        <Notice tone="info" title="Shown separately">
          {coverage.promptMapping.requiresPreviousContext} prompts require previous context and {coverage.promptMapping.ambiguous} are ambiguous; they are excluded from the identifiable denominator. Prompt counts remain descriptive only.
        </Notice>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-9">
        <Stat label="Master entities" value={counts.masterEntities} />
        <Stat label="Approved entities" value={counts.approvedEntities} />
        <Stat label="Excluded" value={counts.excludedEntities} />
        <Stat label="New candidates" value={counts.newEntityCandidates} />
        <Stat label="Variables" value={counts.approvedVariables} hint={`total ${counts.decisionWeightTotal}%`} />
        <Stat label="Weighted entities" value={counts.weightedEntities} />
        <Stat label="Relationships" value={counts.relationships} />
        <Stat label="Topic candidates" value={counts.activeTopics} />
        <Stat label="Approved for export" value={counts.approvedForExport} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Entities by family">
          <HBar data={charts.entitiesByFamily} valueLabel="Entities" />
        </Card>
        <Card title="Weighted decision coverage distribution" description="Fully mapped entities only">
          <VBar data={charts.weightedDistribution.map((d: any) => ({ name: d.bucket, value: d.count }))} />
        </Card>
        <Card title="Entities by applicability (this project)">
          <Donut data={charts.applicability.map((d: any) => ({ name: d.name.replace(/_/g, " "), value: d.value }))} />
        </Card>
        <Card title="Topic coverage by entity family" description="Primary vs supporting coverage of applicable approved entities">
          <StackedFamily data={charts.topicCoverageByFamily} />
        </Card>
        <Card title="Topics by content genre">
          <HBar data={charts.topicsByGenre} valueLabel="Topics" color="#3a9d8f" />
        </Card>
        <Card title="Topics by preliminary search intent" description="AI-estimated, not validated Google intent">
          <Donut data={charts.topicsByIntent.map((d: any) => ({ ...d, name: d.name.replace(/_/g, " ") }))} />
        </Card>
        <Card title="Topics by buyer / customer stage">
          <HBar data={charts.topicsByStage} valueLabel="Topics" color="#e07a1f" />
        </Card>
      </div>
    </>
  );
}
