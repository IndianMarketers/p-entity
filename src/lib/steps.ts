/**
 * The project path shown to users: 10 plain-language steps mapped onto the 12 internal workflow stages.
 * Client-safe (no server imports).
 */
export type StepStatus = "done" | "attention" | "progress" | "failed" | "todo" | "skipped";

export interface StepDef {
  key: string;
  label: string;
  /** path segment under /p/[projectId]; "client" = client page */
  href: string;
  stages: string[];
  optional?: boolean;
  what: string;
  todo: string[];
  why?: string;
}

export const STEPS: StepDef[] = [
  {
    key: "profile",
    label: "Business profile",
    href: "client",
    stages: ["business_context"],
    what: "Tell the app what the client does. Everything later builds on this.",
    todo: ["Add website text or documents (Documents tab), or just type the details", "Click “Generate with AI” — or fill the profile fields yourself", "Check it and click “Approve profile”"],
    why: "The profile only uses the information you give it. Anything uncertain is marked “Requires Review”. No topics are created here.",
  },
  {
    key: "entities",
    label: "Entities",
    href: "entities",
    stages: ["entity_discovery", "entity_approval"],
    what: "The list of concepts a customer needs to understand (e.g. Plot, Property Title, RERA).",
    todo: ["If the list is empty: More → “Get entities from a library”", "Tick rows and click Approve (or Exclude what doesn't fit)", "Click “Approve entity set”"],
    why: "Entities are concepts, not keywords and not blog titles. Excluded entities are never deleted and can be restored. AI can only suggest changes; you decide.",
  },
  {
    key: "variables",
    label: "Decision factors",
    href: "variables",
    stages: ["decision_variables"],
    what: "What matters to a customer when deciding, and how much (weights must add up to 100%).",
    todo: ["Load a template, generate with AI, or add factors yourself", "Adjust the weights until the total shows 100%", "Click “Approve framework”"],
    why: "Weights are fixed once approved. Changing them later creates a new version; old scores are kept.",
  },
  {
    key: "weighting",
    label: "Score entities",
    href: "weighting",
    stages: ["entity_weighting"],
    what: "For each entity, mark which factors apply (Yes / No). The app calculates the scores.",
    todo: ["Click “Generate with AI”, or click the cells to set Yes / No", "Check the suggestions, tick rows and click “Confirm AI values”", "Tick rows and click “Approve results”"],
    why: "Score = sum of the weights marked Yes. It decides how much research attention an entity gets — not how many articles to write. Prompt counts never affect it.",
  },
  {
    key: "prompts",
    label: "Prompts",
    href: "prompts",
    stages: ["prompt_mapping", "new_entity_review"],
    optional: true,
    what: "Bring in existing keywords / questions to find concepts you missed.",
    todo: ["More → “Import spreadsheet” (or add prompts one by one)", "Click “Generate with AI” to link each prompt to entities", "Open “New entity suggestions” and approve, map or reject each"],
    why: "Prompts are kept word-for-word. The number of prompts is never treated as demand.",
  },
  {
    key: "context",
    label: "Location / context",
    href: "context",
    stages: ["context_mapping"],
    optional: true,
    what: "Make the framework specific to this city, outlet or product.",
    todo: ["Mark which entities apply here (AI or manually)", "Add named local things (e.g. an airport, a highway) if useful", "Click “Approve context layer”"],
    why: "Nothing is deleted — applicability only controls use in this project. Facts without a checked source stay “Requires Verification”.",
  },
  {
    key: "relationships",
    label: "Relationships",
    href: "relationships",
    stages: ["relationships"],
    what: "Connect entities into real customer questions (e.g. Plot + Road Width + FSI → what can I build?).",
    todo: ["Click “Generate with AI” or add relationships yourself", "Tick rows and click Approve", "Click “Approve relationship layer”"],
  },
  {
    key: "topics",
    label: "Generate topics",
    href: "topics",
    stages: ["topic_generation"],
    what: "Turn approved relationships into topic ideas (broad → medium → narrow).",
    todo: ["Click “Generate with AI” (or add topics yourself)", "Optional: link your prompts to the topics", "Go to the next step to review"],
    why: "Topics are ideas to validate, not final blog recommendations. Approved topics are never changed by regeneration.",
  },
  {
    key: "review",
    label: "Review & approve",
    href: "review",
    stages: ["topic_consolidation", "final_review"],
    what: "Remove overlaps and approve the final list for manual SEO checks.",
    todo: ["“Similar topics” tab → “Find similar topics”, then Merge or Keep both", "Tick the good topics and click “Approve for export”"],
    why: "Nothing is deleted when merging — originals are kept for traceability. Similar wording is not the same as SERP overlap.",
  },
  {
    key: "export",
    label: "Results & export",
    href: "exports",
    stages: ["final_review"],
    what: "Download the Excel workbook. Sheet 13 is left blank for the SEO team's manual SERP work.",
    todo: ["Click “Download Excel workbook”", "Optional: see the Coverage dashboard"],
  },
];

export function combineStatus(statuses: string[]): StepStatus {
  if (!statuses.length) return "todo";
  if (statuses.every((s) => s === "skipped")) return "skipped";
  if (statuses.some((s) => s === "failed")) return "failed";
  if (statuses.some((s) => s === "requires_review" || s === "outdated")) return "attention";
  if (statuses.every((s) => ["approved", "completed", "skipped"].includes(s))) return "done";
  if (statuses.some((s) => s !== "not_started")) return "progress";
  return "todo";
}

export const STATUS_TEXT: Record<StepStatus, string> = {
  done: "Done",
  attention: "Needs your review",
  progress: "In progress",
  failed: "Something failed",
  todo: "Not started",
  skipped: "Skipped",
};

export function stepHref(step: StepDef, projectId: string, clientId: string) {
  return step.href === "client" ? `/clients/${clientId}` : `/p/${projectId}/${step.href}`;
}

/** First step that is not done/skipped. */
export function nextStep(statuses: Record<string, StepStatus>) {
  return STEPS.find((s) => !["done", "skipped"].includes(statuses[s.key] ?? "todo")) ?? STEPS[STEPS.length - 1];
}
