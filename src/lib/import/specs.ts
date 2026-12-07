/**
 * Import specifications: target fields + header aliases for flexible column mapping.
 * Shared by the client-side mapping UI and server-side validation.
 */
export interface ImportField {
  key: string;
  label: string;
  required?: boolean;
  aliases: string[];
  help?: string;
  /** sample value used in the downloadable template */
  example?: string;
}

export interface ImportSpec {
  kind: ImportKind;
  title: string;
  scope: "library" | "client" | "project";
  fields: ImportField[];
  description: string;
}

export type ImportKind =
  | "prompts"
  | "master_entities"
  | "approved_entities"
  | "variables"
  | "weightings"
  | "context"
  | "relationships"
  | "topics"
  | "exclusions";

/**
 * Kept deliberately short: only the columns a person actually needs to fill in. Everything else
 * (IDs, types, levels, review fields) is worked out by the app or the AI steps afterwards.
 * Lists inside a cell are separated by ; , or |
 */
export const IMPORT_SPECS: Record<ImportKind, ImportSpec> = {
  prompts: {
    kind: "prompts",
    title: "Keywords & prompts",
    scope: "project",
    description: "One question per row, kept word for word. Only Prompt is required.",
    fields: [
      { key: "prompt", label: "Prompt", required: true, example: "What is the price of a plot in Nagpur Marina?", aliases: ["prompt", "prompts", "ai prompt", "question", "exact prompt", "user prompt"] },
      { key: "keyword", label: "Keyword", example: "nagpur plot price", aliases: ["keyword", "kw", "keywords", "search term", "query", "focus keyword"] },
      { key: "location", label: "Location", example: "Nagpur", aliases: ["location", "city", "geo", "market", "region"] },
    ],
  },
  master_entities: {
    kind: "master_entities",
    title: "Industry library",
    scope: "library",
    description: "One concept per row. Only Entity name is required; the AI can fill in the rest later.",
    fields: [
      { key: "name", label: "Entity name", required: true, example: "RERA Registration", aliases: ["entity", "entity name", "name", "concept"] },
      { key: "family", label: "Family", example: "Legal and Approvals", aliases: ["family", "entity family", "category", "group", "cluster", "entity category"] },
      { key: "definition", label: "Definition", example: "State registration a project needs before it can be sold.", aliases: ["definition", "description", "meaning", "entity definition"] },
      { key: "attributes", label: "Attributes", example: "registration number; validity; project name", aliases: ["attributes", "attribute", "properties", "entity attributes"], help: "Separated by ; , or |" },
    ],
  },
  approved_entities: {
    kind: "approved_entities",
    title: "Approved client entities",
    scope: "client",
    description: "Names that match the client set are approved; new names are added for review.",
    fields: [
      { key: "name", label: "Entity name", required: true, example: "RERA Registration", aliases: ["entity", "entity name", "name"] },
      { key: "status", label: "Status", example: "approved", aliases: ["status", "approved", "decision", "review status"], help: "approved / excluded (blank = approved)" },
    ],
  },
  exclusions: {
    kind: "exclusions",
    title: "Entity exclusion list",
    scope: "client",
    description: "Entities to leave out for this client. Names that do not match are reported.",
    fields: [
      { key: "name", label: "Entity name", required: true, example: "Escrow Account", aliases: ["entity", "entity name", "name", "entity id", "id", "code"] },
      { key: "reason", label: "Reason", example: "Not used in Indian plot sales", aliases: ["reason", "notes", "comment"] },
    ],
  },
  variables: {
    kind: "variables",
    title: "Decision factors",
    scope: "client",
    description: "One buying factor per row. Weights must add up to 100.",
    fields: [
      { key: "name", label: "Factor", required: true, example: "Legal Title Safety", aliases: ["factor", "variable", "variable name", "name", "decision variable", "decision factor"] },
      { key: "weight", label: "Weight %", required: true, example: "20", aliases: ["weight", "weight %", "weightage", "percentage", "%", "fixed weight"] },
      { key: "definition", label: "Definition", example: "Is the land title clear and the plot legally safe to buy?", aliases: ["definition", "description"] },
    ],
  },
  weightings: {
    kind: "weightings",
    title: "Entity scores (Yes/No per factor)",
    scope: "client",
    description: "One row per entity, then one column per factor code (V1, V2 ...) with Yes or No.",
    fields: [{ key: "name", label: "Entity name", required: true, example: "RERA Registration", aliases: ["entity", "entity name", "name"] }],
  },
  context: {
    kind: "context",
    title: "Local context",
    scope: "project",
    description: "Real, named local things (places, projects, rules). Rows without a source URL stay 'needs checking'.",
    fields: [
      { key: "name", label: "Name", required: true, example: "MIHAN SEZ", aliases: ["named contextual instance", "instance", "context instance", "name", "named instance"] },
      { key: "entity", label: "Is a (entity)", example: "Employment Hub", aliases: ["is a", "generic entity", "entity", "entity id", "generic entity id"] },
      { key: "sourceUrl", label: "Source URL", example: "https://en.wikipedia.org/wiki/MIHAN", aliases: ["source url", "url", "source", "reference"] },
      { key: "excerpt", label: "Notes", example: "Special economic zone next to Nagpur airport", aliases: ["notes", "extracted information", "excerpt", "evidence"] },
    ],
  },
  relationships: {
    kind: "relationships",
    title: "Entity relationships",
    scope: "project",
    description: "Which concepts go together. Entity names must already be in the client set.",
    fields: [
      { key: "primary", label: "Entity", required: true, example: "RERA Registration", aliases: ["entity", "primary entity", "primary", "primary entity id"] },
      { key: "supporting", label: "Related entities", example: "Layout Approval; Clear Title", aliases: ["related entities", "supporting entities", "supporting", "secondary entities"] },
      { key: "description", label: "How they relate", example: "A RERA project must also have layout approval and clear title", aliases: ["how they relate", "description", "relationship description"] },
    ],
  },
  topics: {
    kind: "topics",
    title: "Topics",
    scope: "project",
    description: "Topics you already have. They come in as candidates for review.",
    fields: [
      { key: "narrow", label: "Topic", required: true, example: "How to check RERA registration of a plotted project in Nagpur", aliases: ["topic", "narrow topic", "narrow", "title"] },
      { key: "primary", label: "About (entity)", required: true, example: "RERA Registration", aliases: ["about", "about (entity)", "primary entity", "primary", "entity"] },
      { key: "supporting", label: "Other entities", example: "Layout Approval", aliases: ["other entities", "supporting entities", "supporting"] },
      { key: "intent", label: "Searcher is", example: "Learning", aliases: ["searcher is", "intent", "search intent"], help: "Learning / Comparing options / Ready to buy" },
    ],
  },
};

/** A one-row CSV with the expected headers, for the "Download template" button. */
export function templateCsv(kind: ImportKind): string {
  const spec = IMPORT_SPECS[kind];
  const fields = spec.fields;
  const q = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const head = fields.map((f) => f.label);
  const row = fields.map((f) => f.example ?? "");
  if (kind === "weightings") {
    head.push("V1", "V2", "V3");
    row.push("Yes", "No", "Yes");
  }
  return [head.map(q).join(","), row.map(q).join(",")].join("\n") + "\n";
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9%#]/g, " ").replace(/\s+/g, " ").trim();

/** Auto-map file headers to spec fields by alias. Returns fieldKey -> header. */
export function autoMapColumns(spec: ImportSpec, headers: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const used = new Set<string>();
  for (const f of spec.fields) {
    const candidates = [f.key, f.label, ...f.aliases].map(norm);
    const hit = headers.find((h) => !used.has(h) && candidates.includes(norm(h)));
    if (hit) {
      out[f.key] = hit;
      used.add(hit);
    }
  }
  return out;
}

export function applyMapping(row: Record<string, string>, mapping: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [field, header] of Object.entries(mapping)) if (header) out[field] = (row[header] ?? "").toString().trim();
  return out;
}

/** For the weightings import: detect variable code columns like "V1", "V10 - Legal". */
export function detectVariableColumns(headers: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of headers) {
    const m = h.trim().match(/^(V\d{1,2})\b/i);
    if (m) out[m[1].toUpperCase()] = h;
  }
  return out;
}

export function parseYesNo(v: string): "yes" | "no" | "unreviewed" | null {
  const s = (v ?? "").toString().trim().toLowerCase();
  if (["yes", "y", "1", "true", "✓", "x"].includes(s)) return "yes";
  if (["no", "n", "0", "false", "-"].includes(s)) return "no";
  if (["", "unreviewed", "?", "tbd"].includes(s)) return "unreviewed";
  return null;
}
