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

export const IMPORT_SPECS: Record<ImportKind, ImportSpec> = {
  prompts: {
    kind: "prompts",
    title: "Keywords & prompts",
    scope: "project",
    description: "Every row is preserved with its exact wording. Duplicates are flagged, never silently removed.",
    fields: [
      { key: "keyword", label: "Keyword", aliases: ["keyword", "kw", "keywords", "search term", "query", "focus keyword"] },
      { key: "prompt", label: "Prompt", required: true, aliases: ["prompt", "prompts", "ai prompt", "question", "exact prompt", "user prompt"] },
      { key: "location", label: "Location", aliases: ["location", "city", "geo", "market", "region"] },
      { key: "promptType", label: "Prompt type", aliases: ["prompt type", "type", "category"], help: "Target / Generic / Unknown" },
      { key: "source", label: "Source", aliases: ["source", "origin"] },
      { key: "targetUrl", label: "Target URL", aliases: ["target url", "url", "landing page", "target page", "page url"] },
      { key: "persona", label: "Persona", aliases: ["persona", "audience", "buyer persona"] },
      { key: "notes", label: "Notes", aliases: ["notes", "note", "comments", "remarks"] },
    ],
  },
  master_entities: {
    kind: "master_entities",
    title: "Master entity library",
    scope: "library",
    description: "Imports into a draft library version. Original IDs are preserved as entity codes.",
    fields: [
      { key: "code", label: "Entity ID", aliases: ["entity id", "id", "entity code", "code", "eid", "s no", "sr no", "#"] },
      { key: "name", label: "Entity name", required: true, aliases: ["entity", "entity name", "name", "concept"] },
      { key: "family", label: "Entity family", aliases: ["family", "entity family", "category", "group", "cluster", "entity category"] },
      { key: "definition", label: "Definition", aliases: ["definition", "description", "meaning", "entity definition"] },
      { key: "attributes", label: "Attributes", aliases: ["attributes", "attribute", "properties", "entity attributes"], help: "Separated by ; , or |" },
      { key: "aliases", label: "Aliases / synonyms", aliases: ["aliases", "synonyms", "alias", "alternate names"] },
      { key: "parent", label: "Parent entity", aliases: ["parent", "parent entity", "parent id"] },
      { key: "level", label: "Entity level", aliases: ["level", "entity level"] },
      { key: "role", label: "Entity role", aliases: ["role", "entity role", "type", "entity type"] },
      { key: "applicability", label: "Applicability type", aliases: ["applicability", "applicability type"] },
    ],
  },
  approved_entities: {
    kind: "approved_entities",
    title: "Approved client entities",
    scope: "client",
    description: "Marks matching entities (by ID or name) as approved in the client set; unmatched rows are added as manual entities pending review.",
    fields: [
      { key: "code", label: "Entity ID", aliases: ["entity id", "id", "code", "eid"] },
      { key: "name", label: "Entity name", required: true, aliases: ["entity", "entity name", "name"] },
      { key: "family", label: "Entity family", aliases: ["family", "entity family", "category"] },
      { key: "definition", label: "Definition", aliases: ["definition", "description"] },
      { key: "attributes", label: "Attributes", aliases: ["attributes", "attribute"] },
      { key: "status", label: "Status", aliases: ["status", "approved", "decision", "review status"], help: "approved / excluded / pending" },
    ],
  },
  exclusions: {
    kind: "exclusions",
    title: "Entity exclusion list",
    scope: "client",
    description: "Excludes entities by original ID (preferred) or name. Unmatched IDs are reported, never invented.",
    fields: [
      { key: "code", label: "Entity ID", aliases: ["entity id", "id", "code", "eid"] },
      { key: "name", label: "Entity name", aliases: ["entity", "entity name", "name"] },
      { key: "reason", label: "Reason", aliases: ["reason", "notes", "comment"] },
    ],
  },
  variables: {
    kind: "variables",
    title: "Decision variable framework",
    scope: "client",
    description: "Creates a new draft framework version. Weights must total exactly 100% before approval.",
    fields: [
      { key: "code", label: "Variable ID", aliases: ["variable id", "id", "code", "vid", "variable code"] },
      { key: "name", label: "Variable name", required: true, aliases: ["variable", "variable name", "name", "decision variable"] },
      { key: "weight", label: "Weight %", required: true, aliases: ["weight", "weight %", "weightage", "percentage", "%", "fixed weight"] },
      { key: "definition", label: "Definition", aliases: ["definition", "description"] },
      { key: "inclusion", label: "Inclusion criteria", aliases: ["inclusion", "inclusion criteria", "include"] },
      { key: "exclusion", label: "Exclusion criteria", aliases: ["exclusion", "exclusion criteria", "exclude"] },
      { key: "examples", label: "Examples", aliases: ["examples", "example"] },
      { key: "reason", label: "Weight reason", aliases: ["reason", "weight reason", "rationale"] },
    ],
  },
  weightings: {
    kind: "weightings",
    title: "Existing entity weightings (Yes/No matrix)",
    scope: "client",
    description: "One row per entity; one column per variable code (V1, V2 ...) containing Yes/No. Values import as user-reviewed; percentages are recalculated by the application.",
    fields: [
      { key: "code", label: "Entity ID", aliases: ["entity id", "id", "code", "eid"] },
      { key: "name", label: "Entity name", aliases: ["entity", "entity name", "name"] },
      { key: "reason", label: "Mapping reasoning", aliases: ["reason", "reasoning", "mapping reasoning", "notes"] },
    ],
  },
  context: {
    kind: "context",
    title: "Context research",
    scope: "project",
    description: "Named context instances linked to generic entities. Rows without a source URL stay 'Requires Verification'.",
    fields: [
      { key: "entity", label: "Generic entity (ID or name)", aliases: ["generic entity", "entity", "entity id", "generic entity id"] },
      { key: "name", label: "Named contextual instance", required: true, aliases: ["named contextual instance", "instance", "context instance", "name", "named instance"] },
      { key: "contextType", label: "Context type", aliases: ["context type", "type"] },
      { key: "attributes", label: "Attributes", aliases: ["attributes", "attribute"] },
      { key: "relationship", label: "Relationship", aliases: ["relationship", "relation"] },
      { key: "applicability", label: "Applicability", aliases: ["applicability"] },
      { key: "sourceUrl", label: "Source URL", aliases: ["source url", "url", "source", "reference"] },
      { key: "sourceTitle", label: "Source title", aliases: ["source title", "title"] },
      { key: "excerpt", label: "Extracted information", aliases: ["extracted information", "excerpt", "evidence", "notes"] },
    ],
  },
  relationships: {
    kind: "relationships",
    title: "Entity relationships",
    scope: "project",
    description: "Primary entity + supporting entities (IDs or names). Unknown entities are rejected per row.",
    fields: [
      { key: "primary", label: "Primary entity", required: true, aliases: ["primary entity", "primary", "primary entity id"] },
      { key: "supporting", label: "Supporting entities", aliases: ["supporting entities", "supporting", "secondary entities"] },
      { key: "attribute", label: "Attribute", aliases: ["attribute", "attributes"] },
      { key: "type", label: "Relationship type", aliases: ["relationship type", "type", "relation"] },
      { key: "description", label: "Description", aliases: ["description", "relationship description"] },
      { key: "context", label: "Context", aliases: ["context"] },
    ],
  },
  topics: {
    kind: "topics",
    title: "Existing topic mappings",
    scope: "project",
    description: "Imports existing topic hypotheses. They remain unvalidated candidates.",
    fields: [
      { key: "primary", label: "Primary entity", required: true, aliases: ["primary entity", "primary", "entity"] },
      { key: "supporting", label: "Supporting entities", aliases: ["supporting entities", "supporting"] },
      { key: "broad", label: "Broad topic", required: true, aliases: ["broad topic", "broad"] },
      { key: "medium", label: "Medium topic", required: true, aliases: ["medium topic", "medium"] },
      { key: "narrow", label: "Narrow topic", required: true, aliases: ["narrow topic", "narrow", "topic", "title"] },
      { key: "attribute", label: "Attribute / relationship", aliases: ["attribute", "relationship"] },
      { key: "topicType", label: "Topic type", aliases: ["topic type", "type"] },
      { key: "intent", label: "Search intent", aliases: ["intent", "search intent"] },
      { key: "stage", label: "Buyer stage", aliases: ["buyer stage", "stage", "journey stage"] },
      { key: "genre", label: "Content genre", aliases: ["genre", "content genre"] },
      { key: "targetUrl", label: "Target URL", aliases: ["target url", "url", "destination url"] },
    ],
  },
};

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
