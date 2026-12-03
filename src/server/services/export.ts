/**
 * Excel / CSV export. The workbook contains 14 sheets; the Manual SEO Validation sheet has blank columns
 * for the team's manual work and is NEVER auto-populated with SEO metrics.
 */
import ExcelJS from "exceljs";
import { and, eq, inArray } from "drizzle-orm";
import * as s from "@/db/schema";
import { audit, loadProject, type Ctx } from "../access";
import { currentFramework, variablesFor } from "./common";
import { listClientEntities, reconcile } from "./entities";
import { weightingMatrix } from "./weighting";
import { listPrompts, listCandidates } from "./prompts";
import { contextState } from "./context";
import { listRelationships } from "./relationships";
import { listTopics, listClusters } from "./topics";
import { masterEntitiesWithDetail } from "./libraries";
import { toCsv } from "@/lib/security/spreadsheet";
import { assignPriorityBand } from "@/lib/calc/weighting";

type Fmt = "pct" | "int" | "text" | "date";
interface Col {
  header: string;
  width?: number;
  fmt?: Fmt;
}
interface SheetData {
  name: string;
  title?: string;
  columns: Col[];
  rows: unknown[][];
  /** optional per-row formulas keyed by column index -> builder(rowNumber) */
  formulas?: Record<number, (r: number) => string>;
  statusCol?: number;
  note?: string;
}

const label = (v: string) => (v ?? "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const join = (a: Array<string | undefined | null>, sep = "; ") => a.filter(Boolean).join(sep);

export const SHEET_KEYS = [
  "01 Project Overview",
  "02 Master Entities",
  "03 Approved Entities",
  "04 Decision Variables",
  "05 Entity Weighting",
  "06 Prompt Mapping",
  "07 New Entity Review",
  "08 Context Mapping",
  "09 Entity Relationships",
  "10 Topic Universe",
  "11 Topic Consolidation",
  "12 Final Topics",
  "13 Manual SEO Validation",
  "14 Definitions & Guide",
] as const;

const TOPIC_COLS: Col[] = [
  { header: "Topic ID", width: 10 },
  { header: "Client", width: 16 },
  { header: "Project", width: 16 },
  { header: "Context", width: 22 },
  { header: "Topic Type", width: 16 },
  { header: "Entity Family", width: 22 },
  { header: "Primary Entity", width: 22 },
  { header: "Primary Entity ID", width: 12 },
  { header: "Primary Entity Weight %", width: 14, fmt: "pct" },
  { header: "Supporting Entities", width: 34 },
  { header: "Entity Count", width: 10, fmt: "int" },
  { header: "Attribute / Relationship", width: 24 },
  { header: "Named Context Instances", width: 24 },
  { header: "Content Genre", width: 16 },
  { header: "Broad Topic", width: 26 },
  { header: "Medium Topic", width: 30 },
  { header: "Narrow Topic", width: 44 },
  { header: "Topic Depth", width: 11 },
  { header: "Preliminary Search Intent", width: 18 },
  { header: "Buyer / Customer Stage", width: 16 },
  { header: "Relevant Exact Prompts", width: 50 },
  { header: "Suggested Prompt Placement", width: 30 },
  { header: "Suggested Content Role", width: 20 },
  { header: "Target Destination URL", width: 36 },
  { header: "Suggested Anchor Concept", width: 22 },
  { header: "Relationship Source", width: 18 },
  { header: "Source References", width: 24 },
  { header: "Semantic Consolidation Status", width: 22 },
  { header: "Review Status", width: 18 },
  { header: "Notes", width: 30 },
];

export async function buildSheets(ctx: Ctx, projectId: string): Promise<SheetData[]> {
  const { project, client } = await loadProject(ctx, projectId);
  const db = ctx.db;
  const ind = client.industryId ? (await db.select().from(s.industries).where(eq(s.industries.id, client.industryId)))[0] : null;
  const fw = await currentFramework(db, client.id);
  const pages = await db.select().from(s.targetPages).where(eq(s.targetPages.projectId, projectId));
  const lib = client.baseLibraryVersionId
    ? (
        await db
          .select({ v: s.entityLibraryVersions, l: s.entityLibraries })
          .from(s.entityLibraryVersions)
          .innerJoin(s.entityLibraries, eq(s.entityLibraries.id, s.entityLibraryVersions.libraryId))
          .where(eq(s.entityLibraryVersions.id, client.baseLibraryVersionId))
      )[0]
    : null;
  const rec = await reconcile(ctx, client.id);
  const profile = (await db.select().from(s.businessProfiles).where(and(eq(s.businessProfiles.clientId, client.id), eq(s.businessProfiles.status, "approved"))))[0];

  const sheets: SheetData[] = [];

  /* 01 Overview */
  const ov: unknown[][] = [
    ["Client", client.name],
    ["Website", client.websiteUrl],
    ["Industry", ind?.name ?? client.industryLabel],
    ["Sub-industry", client.subIndustry],
    ["Primary offerings", client.primaryOfferings],
    ["Business objective", client.businessObjective],
    ["Target audience", client.targetAudience],
    ["Project", project.name],
    ["Project type", label(project.projectType)],
    ["Project context", join([project.locality, project.city, project.state, project.country, project.productCategory, project.serviceCategory, project.audienceType, project.useCase], ", ")],
    ["Target URLs", pages.map((p) => p.url).join("\n")],
    ["Business Context Profile", profile ? `v${profile.version} approved ${profile.approvedAt?.toISOString().slice(0, 10)}` : "Not approved"],
    ["Master entity library", lib ? `${lib.l.name} v${lib.v.version} (${lib.v.status})` : "None"],
    ["Decision framework", fw.approved ? `v${fw.approved.version} approved ${fw.approved.approvedAt?.toISOString().slice(0, 10)}` : "Not approved"],
    ["Context layer", project.contextApprovedAt ? `Approved ${project.contextApprovedAt.toISOString().slice(0, 10)}` : (project.stageFlags?.context_mapping?.skipped ? "Skipped" : "Not approved")],
    ["Relationship layer", project.relationshipsApprovedAt ? `Approved ${project.relationshipsApprovedAt.toISOString().slice(0, 10)}` : "Not approved"],
    ["Entity reconciliation", join([`master ${rec.counts.masterCount ?? "n/a"}`, `approved ${rec.counts.approved}`, `excluded ${rec.counts.excluded} (unique IDs ${rec.counts.uniqueExcludedIds})`, `added ${rec.counts.added}`], ", ")],
    ["Reconciliation discrepancies", rec.discrepancies.join("\n") || "None"],
    ["Export date", new Date().toISOString()],
    ["Important", "All topics are unvalidated research hypotheses pending manual SERP / SEMrush validation. No search volumes, traffic or ranking data are included or estimated."],
  ];
  sheets.push({ name: SHEET_KEYS[0], columns: [{ header: "Field", width: 30 }, { header: "Value", width: 100 }], rows: ov });

  /* 02 Master */
  const master = client.baseLibraryVersionId ? await masterEntitiesWithDetail(ctx, client.baseLibraryVersionId) : [];
  sheets.push({
    name: SHEET_KEYS[1],
    columns: [
      { header: "Entity ID", width: 10 },
      { header: "Entity Name", width: 26 },
      { header: "Entity Family", width: 24 },
      { header: "Definition", width: 60 },
      { header: "Attributes", width: 40 },
      { header: "Aliases", width: 26 },
      { header: "Parent", width: 10 },
      { header: "Level", width: 14 },
      { header: "Role", width: 14 },
      { header: "Applicability Type", width: 14 },
      { header: "Audience Concept", width: 10 },
      { header: "Source", width: 12 },
      { header: "Original Ref", width: 12 },
    ],
    rows: master.map((e) => [e.code, e.name, e.family, e.definition, e.attributes.join("; "), e.aliases.join("; "), e.parentCode, label(e.level), label(e.role), label(e.applicabilityType), e.isAudienceConcept ? "Yes" : "No", e.source, e.originalRef]),
    note: master.length ? undefined : "No master library linked to this client.",
  });

  /* 03 Approved / client set */
  const ce = await listClientEntities(ctx, client.id);
  sheets.push({
    name: SHEET_KEYS[2],
    columns: [
      { header: "Entity ID", width: 10 },
      { header: "Entity Name", width: 26 },
      { header: "Entity Family", width: 24 },
      { header: "Definition", width: 60 },
      { header: "Attributes", width: 40 },
      { header: "Level", width: 14 },
      { header: "Role", width: 14 },
      { header: "Source", width: 16 },
      { header: "Original Ref", width: 12 },
      { header: "Criticality", width: 12 },
      { header: "Review Status", width: 14 },
      { header: "Merged Into", width: 10 },
      { header: "Version", width: 8, fmt: "int" },
    ],
    rows: ce.map((e) => [e.code, e.name, e.familyName, e.definition, e.attributes.join("; "), label(e.level), label(e.role), label(e.source), e.originalRef, label(e.criticality), label(e.status), e.mergedIntoCode, e.version]),
    statusCol: 10,
  });

  /* 04 Variables */
  const vars = fw.approved ? await variablesFor(db, fw.approved.id) : [];
  sheets.push({
    name: SHEET_KEYS[3],
    columns: [
      { header: "Variable ID", width: 10 },
      { header: "Variable Name", width: 30 },
      { header: "Definition", width: 60 },
      { header: "Fixed Weight %", width: 12, fmt: "pct" },
      { header: "Inclusion Criteria", width: 40 },
      { header: "Exclusion Criteria", width: 40 },
      { header: "Examples", width: 30 },
      { header: "Weight Reason", width: 40 },
      { header: "Framework Version", width: 12 },
    ],
    rows: vars.map((v) => [v.code, v.name, v.definition, Number(v.weight) / 100, v.inclusionCriteria, v.exclusionCriteria, v.examples, v.weightReason, `v${fw.approved!.version}`]),
    note: vars.length ? undefined : "No approved decision framework.",
  });

  /* 05 Weighting (formula-based where practical) */
  const wm = await weightingMatrix(ctx, client.id);
  const n = vars.length;
  const firstVarCol = 5; // 1-based column E
  const colLetter = (i: number) => {
    let x = i,
      out = "";
    while (x > 0) {
      const m = (x - 1) % 26;
      out = String.fromCharCode(65 + m) + out;
      x = Math.floor((x - 1) / 26);
    }
    return out;
  };
  const wRows = (wm?.rows ?? []).map((r) => {
    const yn = vars.map((v) => {
      const val = r.mappings[v.id]?.value;
      return val === "yes" ? "Yes" : val === "no" ? "No" : "Unreviewed";
    });
    return [
      r.entity.code,
      r.entity.familyName,
      r.entity.name,
      r.attributes.join("; "),
      ...yn,
      vars.filter((v) => r.mappings[v.id]?.value === "yes").map((v) => v.code).join(", "),
      r.result.variableCount,
      r.result.variableCoverage / 100,
      r.result.weightedCoverage / 100,
      r.entity.criticality === "not_assessed" ? "" : label(r.entity.criticality),
      assignPriorityBand(r.result.weightedCoverage, wm?.bands ?? [], r.result.isComplete),
      vars
        .filter((v) => r.mappings[v.id]?.value === "yes" && r.mappings[v.id]?.reason)
        .map((v) => `${v.code}: ${r.mappings[v.id].reason}`)
        .join(" | "),
      r.result.status === "approved" ? "Approved" : r.result.isComplete ? "Preliminary (complete)" : "Preliminary (incomplete)",
      fw.approved ? `v${fw.approved.version}` : "",
    ];
  });
  const vcStart = firstVarCol + n; // applicable variables col
  const formulas: Record<number, (r: number) => string> = {};
  if (n > 0) {
    const range = (r: number) => `${colLetter(firstVarCol)}${r}:${colLetter(firstVarCol + n - 1)}${r}`;
    formulas[vcStart] = (r) => `COUNTIF(${range(r)},"Yes")`; // variable count (0-based index vcStart = col vcStart+1)
    formulas[vcStart + 1] = (r) => `${colLetter(vcStart + 1)}${r}/${n}`;
    formulas[vcStart + 2] = (r) => vars.map((_, i) => `IF(${colLetter(firstVarCol + i)}${r}="Yes",'${SHEET_KEYS[3]}'!$D$${i + 2},0)`).join("+");
  }
  sheets.push({
    name: SHEET_KEYS[4],
    columns: [
      { header: "Entity ID", width: 10 },
      { header: "Entity Family", width: 22 },
      { header: "Entity Name", width: 24 },
      { header: "Attributes", width: 30 },
      ...vars.map((v) => ({ header: `${v.code} ${v.name}`, width: 12 })),
      { header: "Applicable Variables", width: 22 },
      { header: "Variable Count", width: 10, fmt: "int" as Fmt },
      { header: "Variable Coverage %", width: 12, fmt: "pct" as Fmt },
      { header: "Weighted Decision Coverage %", width: 14, fmt: "pct" as Fmt },
      { header: "Criticality (optional)", width: 12 },
      { header: "Priority Band", width: 16 },
      { header: "Mapping Reasoning", width: 60 },
      { header: "Review Status", width: 18 },
      { header: "Framework Version", width: 10 },
    ],
    rows: wRows,
    formulas,
    statusCol: 4 + n + 7,
    note: "Variable Count, Variable Coverage and Weighted Decision Coverage are live formulas. Unreviewed is not treated as No; incomplete rows are preliminary.",
  });

  /* 06 Prompt mapping */
  const prompts = await listPrompts(ctx, projectId);
  sheets.push({
    name: SHEET_KEYS[5],
    columns: [
      { header: "Prompt ID", width: 10 },
      { header: "Keyword", width: 24 },
      { header: "Exact Prompt", width: 60 },
      { header: "Location", width: 14 },
      { header: "Existing Entity", width: 34 },
      { header: "Attribute", width: 28 },
      { header: "New Entity", width: 26 },
      { header: "New Attribute", width: 22 },
      { header: "Mapping Status", width: 20 },
      { header: "Entity IDs", width: 18 },
      { header: "Matching Reasoning", width: 40 },
      { header: "Prompt Type", width: 10 },
      { header: "Duplicate Status", width: 16 },
      { header: "Source", width: 14 },
    ],
    rows: prompts.map((p) => [
      p.code,
      p.keyword,
      p.promptText,
      p.location,
      p.entities.map((e) => e.name).join("; "),
      p.attributes.filter((a) => !a.isNew).map((a) => a.name).join("; "),
      p.newEntities.map((e) => `${e.name} (${label(e.status)})`).join("; "),
      p.attributes.filter((a) => a.isNew).map((a) => a.name).join("; "),
      label(p.mappingStatus),
      p.entities.map((e) => e.code).join(", "),
      p.entities.map((e) => e.reasoning).filter(Boolean).join(" | ") || p.mappingReasoning,
      label(p.promptType),
      label(p.duplicateStatus) + (p.duplicateOfCode ? ` of ${p.duplicateOfCode}` : ""),
      p.mappingSource,
    ]),
    statusCol: 8,
    note: "Prompt counts are descriptive only and are never used as demand, weighting or priority.",
  });

  /* 07 New entity review */
  const cands = await listCandidates(ctx, client.id);
  sheets.push({
    name: SHEET_KEYS[6],
    columns: [
      { header: "Suggested Entity", width: 24 },
      { header: "Definition", width: 50 },
      { header: "Entity Family", width: 20 },
      { header: "Suggested Attributes", width: 30 },
      { header: "Related Existing Entities", width: 30 },
      { header: "Source Prompts", width: 60 },
      { header: "Reason It May Be Distinct", width: 40 },
      { header: "Duplicate Warning", width: 30 },
      { header: "Previously Excluded", width: 14 },
      { header: "Status / Decision", width: 18 },
      { header: "Resolved Entity", width: 20 },
      { header: "Source", width: 16 },
    ],
    rows: cands.map((c) => [
      c.name,
      c.definition,
      c.familyName,
      c.suggestedAttributes.join("; "),
      c.relatedEntities.map((e) => `${e.code} ${e.name}`).join("; "),
      c.prompts.map((p) => `${p.code}: ${p.text}`).join("\n"),
      c.reasonDistinct,
      c.duplicateWarning,
      c.previouslyExcluded ? `${c.previouslyExcluded.code} ${c.previouslyExcluded.name}` : "",
      label(c.status),
      c.resolvedEntity ? `${c.resolvedEntity.code} ${c.resolvedEntity.name}` : "",
      label(c.source),
    ]),
    statusCol: 9,
  });

  /* 08 Context */
  const cs = await contextState(ctx, projectId);
  const ctxRows: unknown[][] = cs.instances.map((i) => [
    i.code,
    client.name,
    project.name,
    i.entity?.code ?? "",
    i.entity?.name ?? "",
    label(i.contextType),
    i.name,
    i.attributes.join("; "),
    i.relationship,
    label(i.applicability),
    i.sources.map((x) => x.url).filter(Boolean).join("\n"),
    i.sources.map((x) => x.title).filter(Boolean).join("\n"),
    i.sources.map((x) => x.excerpt).filter(Boolean).join("\n"),
    i.sources.map((x) => (x.verifiedAt ? new Date(x.verifiedAt).toISOString().slice(0, 10) : "")).filter(Boolean).join("\n"),
    label(i.verificationStatus),
    label(i.reviewStatus),
  ]);
  for (const a of cs.applicability)
    ctxRows.push(["", client.name, project.name, a.entity.code, a.entity.name, "Entity applicability", "", "", a.reason, label(a.applicability), "", "", "", "", a.userReviewed ? "User reviewed" : "AI suggested / unreviewed", a.reviewed ? "Reviewed" : "Requires Review"]);
  sheets.push({
    name: SHEET_KEYS[7],
    columns: [
      { header: "Context ID", width: 9 },
      { header: "Client", width: 14 },
      { header: "Project", width: 14 },
      { header: "Generic Entity ID", width: 10 },
      { header: "Generic Entity", width: 22 },
      { header: "Context Type", width: 16 },
      { header: "Named Contextual Instance", width: 26 },
      { header: "Attribute", width: 26 },
      { header: "Relationship", width: 30 },
      { header: "Applicability", width: 16 },
      { header: "Source URL", width: 36 },
      { header: "Source Title", width: 26 },
      { header: "Extracted Information", width: 40 },
      { header: "Verification Date", width: 12 },
      { header: "Verification Status", width: 18 },
      { header: "Review Status", width: 14 },
    ],
    rows: ctxRows,
    statusCol: 15,
  });

  /* 09 Relationships */
  const rels = await listRelationships(ctx, projectId);
  sheets.push({
    name: SHEET_KEYS[8],
    columns: [
      { header: "Relationship ID", width: 10 },
      { header: "Primary Entity", width: 22 },
      { header: "Primary Entity Weight %", width: 12, fmt: "pct" },
      { header: "Supporting Entities", width: 36 },
      { header: "Attribute", width: 20 },
      { header: "Relationship Type", width: 16 },
      { header: "Relationship Description", width: 50 },
      { header: "Context", width: 18 },
      { header: "Named Context Instances", width: 24 },
      { header: "Relevant Exact Prompts", width: 50 },
      { header: "Source", width: 16 },
      { header: "Review Status", width: 14 },
    ],
    rows: rels.map((r) => [
      r.code,
      r.primary ? `${r.primary.code} ${r.primary.name}` : "",
      r.primaryWeight === null ? "" : r.primaryWeight / 100,
      r.supporting.map((x) => `${x.code} ${x.name}`).join("; "),
      r.attribute,
      label(r.relationshipType === "custom" ? r.customType : r.relationshipType),
      r.description,
      r.contextLabel,
      r.contexts.map((c) => c.name).join("; "),
      r.prompts.map((p) => `${p.code}: ${p.text}`).join("\n"),
      label(r.source),
      label(r.reviewStatus),
    ]),
    statusCol: 11,
  });

  /* 10 / 12 Topics */
  const topics = await listTopics(ctx, projectId, { includeInactive: true });
  const topicRow = (t: (typeof topics)[number]) => [
    t.code,
    t.client,
    t.project,
    t.contextLabel,
    t.topicType === "generic" ? "Generic" : "Context-Specific",
    t.primary?.family ?? "",
    t.primary?.name ?? "",
    t.primary?.code ?? "",
    t.primaryWeight === null ? "" : t.primaryWeight / 100,
    t.supporting.map((x) => `${x.code} ${x.name}${x.weight !== null ? ` (${x.weight}%)` : ""}`).join("; "),
    t.entityCount,
    t.attribute,
    t.contexts.map((c) => c.name).join("; "),
    t.contentGenre,
    t.broadTopic,
    t.mediumTopic,
    t.narrowTopic,
    label(t.topicDepth),
    label(t.searchIntent) + " (preliminary)",
    t.buyerStage,
    t.prompts.map((p) => `${p.code}: ${p.text}`).join("\n"),
    t.prompts.map((p) => `${p.code}: ${label(p.placement)}`).join("\n"),
    label(t.contentRole),
    t.targets.map((x) => x.url).join("\n") || t.targetUrl,
    t.anchorConcept,
    label(t.relationshipSource),
    join([t.relationshipCode && `Relationship ${t.relationshipCode}`, t.lineageCodes.length ? `Lineage: ${t.lineageCodes.join(", ")}` : "", t.reason]),
    label(t.consolidationStatus) + (t.mergedIntoCode ? ` -> ${t.mergedIntoCode}` : t.parentCode ? ` (parent ${t.parentCode})` : t.sectionOfCode ? ` (section of ${t.sectionOfCode})` : ""),
    label(t.reviewStatus) + (t.isOutdated ? " (outdated)" : ""),
    t.notes,
  ];
  sheets.push({ name: SHEET_KEYS[9], columns: TOPIC_COLS, rows: topics.map(topicRow), statusCol: 28, note: "All rows are unvalidated topic hypotheses." });

  /* 11 Consolidation */
  const clusters = await listClusters(ctx, projectId);
  sheets.push({
    name: SHEET_KEYS[10],
    columns: [
      { header: "Group ID", width: 9 },
      { header: "Classification", width: 20 },
      { header: "Method", width: 10 },
      { header: "Similarity", width: 10 },
      { header: "Related Topic IDs", width: 18 },
      { header: "Topics", width: 60 },
      { header: "Comparison Reasoning", width: 60 },
      { header: "Proposed Consolidated Topic", width: 40 },
      { header: "Status", width: 10 },
      { header: "User Decision", width: 14 },
      { header: "Resulting Topic", width: 12 },
    ],
    rows: clusters.map((c) => [
      c.code,
      label(c.kind),
      c.method,
      Math.round(c.similarity * 1000) / 1000,
      c.members.map((m) => m.code).join(", "),
      c.members.map((m) => `${m.code}: ${m.narrowTopic}`).join("\n"),
      c.reasoning,
      String(c.proposedTopic?.narrowTopic ?? ""),
      label(c.status),
      label(c.resolution),
      c.resultTopicCode,
    ]),
    statusCol: 8,
    note: "Semantic similarity is not SERP overlap.",
  });

  const finals = topics.filter((t) => t.reviewStatus === "approved_for_export");
  sheets.push({ name: SHEET_KEYS[11], columns: TOPIC_COLS, rows: finals.map(topicRow), statusCol: 28, note: "Approved for manual SEO validation - not validated blog recommendations." });

  /* 13 Manual SEO validation - blank metric columns */
  sheets.push({
    name: SHEET_KEYS[12],
    columns: [
      { header: "Topic ID", width: 10 },
      { header: "Candidate Topic", width: 50 },
      { header: "Search Query", width: 28 },
      { header: "Ranking URL", width: 36 },
      { header: "Domain", width: 20 },
      { header: "SERP Position", width: 10 },
      { header: "Estimated Organic Traffic", width: 14 },
      { header: "Organic Keywords", width: 14 },
      { header: "SERP Overlap", width: 12 },
      { header: "Existing Client URL", width: 30 },
      { header: "Content Gap Status", width: 16 },
      { header: "Final Decision", width: 14 },
      { header: "Manual Notes", width: 40 },
    ],
    rows: finals.map((t) => [t.code, t.narrowTopic, "", "", "", "", "", "", "", "", "", "", ""]),
    note: "Columns C-M are intentionally blank for the SEO team's manual SERP / SEMrush work.",
  });

  /* 14 Definitions */
  const defs: Array<[string, string]> = [
    ["Entity", "A reusable subject, object, concept or decision-making factor within an industry. Not a keyword and not a blog topic."],
    ["Attribute", "A characteristic, property or relationship describing an entity (e.g. Plot -> size, frontage, facing). Not an entity by default."],
    ["Decision Variable", "A factor that matters to a customer's decision in the industry, with a fixed percentage weight. All weights in an approved framework total exactly 100%."],
    ["Variable Count", "Number of decision variables marked Yes (materially applicable) for an entity."],
    ["Variable Coverage", "Variable Count / total number of variables x 100."],
    ["Weighted Decision Coverage", "Sum of the fixed weights of the variables marked Yes. Not normalised, not divided by applicable weights. Determines research attention, NOT number of articles."],
    ["Criticality", "Optional separate label (Critical / Important / Supporting). Never changes the weighted decision coverage."],
    ["Entity Applicability", "Whether an approved generic entity applies to this project's context: Applicable, Conditional, Not Applicable or Requires Review. It never deletes the entity."],
    ["Topic Hypothesis", "Primary Entity + Attribute/Relationship + Supporting Entities + Context + Research Intent. Broad / Medium / Narrow are research depths, not three articles. Unvalidated until manual SERP work."],
    ["Semantic Consolidation", "Grouping of similar candidates (duplicates, parent-child, sections). Similarity is semantic/lexical, NOT SERP overlap. Originals and lineage are preserved."],
    ["Preliminary Search Intent", "AI-estimated intent; not validated Google search intent."],
    ["Manual SERP Validation", "Performed by the SEO team outside this application (Google SERP, SEMrush, content gap). Final article decisions happen only after this step."],
    ["Prompt frequency", "The number of prompts mentioning an entity is descriptive only. It is never demand, weighting, priority or traffic evidence."],
  ];
  sheets.push({ name: SHEET_KEYS[13], columns: [{ header: "Term", width: 28 }, { header: "Definition", width: 120 }], rows: defs });
  return sheets;
}

const STATUS_COLORS: Array<[string, string]> = [
  ["Approved", "FFD1FAE5"],
  ["Rejected", "FFFEE2E2"],
  ["Excluded", "FFFEE2E2"],
  ["Pending", "FFFEF3C7"],
  ["Requires", "FFFEF3C7"],
  ["Preliminary", "FFFEF3C7"],
  ["Merged", "FFE0E7FF"],
];

function writeSheet(wb: ExcelJS.Workbook, sh: SheetData) {
  const ws = wb.addWorksheet(sh.name.slice(0, 31), { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = sh.columns.map((c) => ({ header: c.header, width: c.width ?? 16 }));
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F3A5F" } };
  header.alignment = { vertical: "middle", wrapText: true };
  header.height = 30;
  sh.rows.forEach((r, i) => {
    const rowNum = i + 2;
    const row = ws.getRow(rowNum);
    r.forEach((v, j) => {
      const cell = row.getCell(j + 1);
      const f = sh.formulas?.[j];
      if (f) cell.value = { formula: f(rowNum), result: v as number };
      else cell.value = (v ?? "") as ExcelJS.CellValue;
      const fmt = sh.columns[j]?.fmt;
      if (fmt === "pct") cell.numFmt = "0.00%";
      if (fmt === "int") cell.numFmt = "0";
      cell.alignment = { vertical: "top", wrapText: true };
    });
  });
  if (sh.rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: sh.rows.length + 1, column: sh.columns.length } };
  if (sh.statusCol !== undefined && sh.rows.length) {
    const col = ws.getColumn(sh.statusCol + 1).letter;
    ws.addConditionalFormatting({
      ref: `${col}2:${col}${sh.rows.length + 1}`,
      rules: STATUS_COLORS.map(([text, argb], k) => ({
        type: "containsText",
        operator: "containsText",
        text,
        priority: k + 1,
        style: { fill: { type: "pattern", pattern: "solid", bgColor: { argb } } },
      })),
    });
  }
  if (sh.note) {
    // notes sit two rows below the table so they never merge with data cells
    const r = ws.getRow(sh.rows.length + 3);
    r.getCell(1).value = `Note: ${sh.note}`;
    r.getCell(1).font = { italic: true, color: { argb: "FF6B7280" } };
  }
}

export async function buildWorkbook(ctx: Ctx, projectId: string): Promise<{ buffer: Buffer; filename: string }> {
  const { project, client } = await loadProject(ctx, projectId);
  const sheets = await buildSheets(ctx, projectId);
  const wb = new ExcelJS.Workbook();
  wb.creator = "Indian Marketers - P-Entity Intelligence Engine";
  wb.created = new Date();
  for (const sh of sheets) writeSheet(wb, sh);
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const filename = `${client.name}-${project.name}-p-entity-${new Date().toISOString().slice(0, 10)}.xlsx`.replace(/[^\w.-]+/g, "_");
  await ctx.db.insert(s.exportJobs).values({ workspaceId: ctx.workspaceId, projectId, kind: "workbook", filename, createdBy: ctx.userId });
  await audit(ctx, "export.workbook", "project", projectId, { filename }, { projectId });
  return { buffer, filename };
}

export async function buildSingleSheet(ctx: Ctx, projectId: string, sheetName: string, format: "csv" | "xlsx") {
  const { project, client } = await loadProject(ctx, projectId);
  const sheets = await buildSheets(ctx, projectId);
  const sh = sheets.find((x) => x.name === sheetName);
  if (!sh) throw new Error("Unknown sheet");
  const base = `${client.name}-${project.name}-${sh.name}`.replace(/[^\w.-]+/g, "_");
  await ctx.db.insert(s.exportJobs).values({ workspaceId: ctx.workspaceId, projectId, kind: `sheet:${format}`, filename: `${base}.${format}`, createdBy: ctx.userId });
  if (format === "csv") {
    const rows = sh.rows.map((r) => r.map((v, j) => (sh.columns[j]?.fmt === "pct" && typeof v === "number" ? Math.round(v * 10000) / 100 : v)));
    const headers = sh.columns.map((c) => (c.fmt === "pct" ? c.header.replace(/%?$/, "").trim() + " (%)" : c.header));
    return { body: Buffer.from(toCsv(headers, rows), "utf-8"), filename: `${base}.csv`, contentType: "text/csv; charset=utf-8" };
  }
  const wb = new ExcelJS.Workbook();
  writeSheet(wb, { ...sh, formulas: undefined });
  return { body: Buffer.from(await wb.xlsx.writeBuffer()), filename: `${base}.xlsx`, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
}

export { inArray };
