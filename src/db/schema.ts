/**
 * P-Entity Intelligence Engine - relational schema.
 *
 * Layering (see ARCHITECTURE.md):
 *  - Workspace / auth tables
 *  - Industry layer: industries, entity_libraries (+ immutable published versions), master entities
 *  - Client layer: client entity set derived from a master version, decision frameworks
 *  - Project layer: prompts, context, relationships, topics
 *  - System: AI jobs, usage, audit
 *
 * Core relationships are normalised. jsonb is only used for supplementary metadata.
 */
import {
  pgTable,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  numeric,
  uniqueIndex,
  index,
  primaryKey,
  real,
} from "drizzle-orm/pg-core";

const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());
const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).defaultNow().notNull();

/* ------------------------------------------------------------------ */
/* Workspace & auth                                                    */
/* ------------------------------------------------------------------ */

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull().default(""),
  passwordHash: text("password_hash"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    tokenHash: text("token_hash").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const workspaces = pgTable("workspaces", {
  id: id(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

/** role: owner | admin | editor | viewer | restricted (restricted = only clients in client_access) */
export const workspaceMembers = pgTable(
  "workspace_members",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("editor"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
);

/** Client-specific permissions for "restricted" members. */
export const clientAccess = pgTable(
  "client_access",
  {
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("editor"),
  },
  (t) => [primaryKey({ columns: [t.clientId, t.userId] })],
);

/* ------------------------------------------------------------------ */
/* Industry configuration layer                                        */
/* ------------------------------------------------------------------ */

export const industries = pgTable(
  "industries",
  {
    id: id(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /** configurable buyer / customer journey taxonomy */
    journeyStages: jsonb("journey_stages").$type<string[]>().notNull().default([]),
    /** configurable content genres */
    contentGenres: jsonb("content_genres").$type<string[]>().notNull().default([]),
    restrictions: text("restrictions").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("industries_ws_name_uq").on(t.workspaceId, t.name)],
);

export const entityLibraries = pgTable("entity_libraries", {
  id: id(),
  workspaceId: text("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  industryId: text("industry_id")
    .notNull()
    .references(() => industries.id),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  createdAt: createdAt(),
});

/** status: draft (editable) | published (immutable master) */
export const entityLibraryVersions = pgTable(
  "entity_library_versions",
  {
    id: id(),
    libraryId: text("library_id")
      .notNull()
      .references(() => entityLibraries.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    status: text("status").notNull().default("draft"),
    source: text("source").notNull().default("manual"), // ai | import | manual | manual_ai_import | copy
    notes: text("notes").notNull().default(""),
    importSummary: jsonb("import_summary").$type<Record<string, unknown>>(),
    createdBy: text("created_by"),
    createdAt: createdAt(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("elv_lib_version_uq").on(t.libraryId, t.version)],
);

export const entityFamilies = pgTable(
  "entity_families",
  {
    id: id(),
    libraryVersionId: text("library_version_id")
      .notNull()
      .references(() => entityLibraryVersions.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [uniqueIndex("families_version_name_uq").on(t.libraryVersionId, t.name)],
);

/** Master entities. Rows of a published library version are never modified. */
export const entities = pgTable(
  "entities",
  {
    id: id(),
    libraryVersionId: text("library_version_id")
      .notNull()
      .references(() => entityLibraryVersions.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    familyId: text("family_id").references(() => entityFamilies.id),
    definition: text("definition").notNull().default(""),
    parentEntityId: text("parent_entity_id"),
    level: text("level").notNull().default("generic"), // generic | sub_entity | specific_concept | named_instance
    role: text("role").notNull().default("primary"), // primary | secondary | attribute_concept | contextual | conditional
    applicabilityType: text("applicability_type").notNull().default("universal"), // universal | conditional | contextual
    isAudienceConcept: boolean("is_audience_concept").notNull().default(false),
    source: text("source").notNull().default("manual"),
    originalRef: text("original_ref").notNull().default(""),
    sourceRow: integer("source_row"),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("entities_version_code_uq").on(t.libraryVersionId, t.code),
    index("entities_version_idx").on(t.libraryVersionId),
  ],
);

/** Attributes for master entities (entityId) or client entities (clientEntityId). */
export const entityAttributes = pgTable(
  "entity_attributes",
  {
    id: id(),
    entityId: text("entity_id").references(() => entities.id, { onDelete: "cascade" }),
    clientEntityId: text("client_entity_id").references(() => clientEntities.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    source: text("source").notNull().default("manual"),
    status: text("status").notNull().default("approved"), // approved | pending | rejected
    createdAt: createdAt(),
  },
  (t) => [index("attr_entity_idx").on(t.entityId), index("attr_client_entity_idx").on(t.clientEntityId)],
);

export const entityAliases = pgTable(
  "entity_aliases",
  {
    id: id(),
    entityId: text("entity_id").references(() => entities.id, { onDelete: "cascade" }),
    clientEntityId: text("client_entity_id").references(() => clientEntities.id, { onDelete: "cascade" }),
    alias: text("alias").notNull(),
  },
  (t) => [index("alias_entity_idx").on(t.entityId), index("alias_client_entity_idx").on(t.clientEntityId)],
);

/* ------------------------------------------------------------------ */
/* Clients & projects                                                  */
/* ------------------------------------------------------------------ */

export const clients = pgTable(
  "clients",
  {
    id: id(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    websiteUrl: text("website_url").notNull().default(""),
    industryId: text("industry_id").references(() => industries.id),
    industryLabel: text("industry_label").notNull().default(""),
    subIndustry: text("sub_industry").notNull().default(""),
    primaryOfferings: text("primary_offerings").notNull().default(""),
    businessObjective: text("business_objective").notNull().default(""),
    targetAudience: text("target_audience").notNull().default("Not yet defined"),
    businessDescription: text("business_description").notNull().default(""),
    geographicMarket: text("geographic_market").notNull().default(""),
    primaryLanguage: text("primary_language").notNull().default("English"),
    country: text("country").notNull().default(""),
    targetPageTypes: text("target_page_types").notNull().default(""),
    businessPriorities: text("business_priorities").notNull().default(""),
    excludedOfferings: text("excluded_offerings").notNull().default(""),
    contentRestrictions: text("content_restrictions").notNull().default(""),
    competitorInfo: text("competitor_info").notNull().default(""),
    additionalInstructions: text("additional_instructions").notNull().default(""),
    /** the master library version the client entity set was derived from */
    baseLibraryVersionId: text("base_library_version_id").references(() => entityLibraryVersions.id),
    entitySetStatus: text("entity_set_status").notNull().default("not_started"), // not_started | in_review | approved
    entitySetApprovedAt: timestamp("entity_set_approved_at", { withTimezone: true }),
    isDemo: boolean("is_demo").notNull().default(false),
    createdBy: text("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("clients_ws_idx").on(t.workspaceId)],
);

export const clientDocuments = pgTable("client_documents", {
  id: id(),
  clientId: text("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  filename: text("filename").notNull(),
  kind: text("kind").notNull().default("upload"), // upload | pasted | website_extract
  sourceUrl: text("source_url"),
  textContent: text("text_content").notNull(),
  createdAt: createdAt(),
});

/** Versioned Business Context Profile. status: draft | approved | superseded */
export const businessProfiles = pgTable("business_profiles", {
  id: id(),
  clientId: text("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  status: text("status").notNull().default("draft"),
  source: text("source").notNull().default("manual"), // ai | manual | manual_ai_import
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  createdBy: text("created_by"),
  createdAt: createdAt(),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  approvedBy: text("approved_by"),
});

/** project_type: geography | locality | outlet | product_category | service_category | audience_segment | investment_objective | business_vertical | landing_page | custom */
export const projects = pgTable(
  "projects",
  {
    id: id(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    projectType: text("project_type").notNull().default("geography"),
    isGeographic: boolean("is_geographic").notNull().default(true),
    description: text("description").notNull().default(""),
    country: text("country").notNull().default(""),
    state: text("state").notNull().default(""),
    city: text("city").notNull().default(""),
    locality: text("locality").notNull().default(""),
    productCategory: text("product_category").notNull().default(""),
    serviceCategory: text("service_category").notNull().default(""),
    audienceType: text("audience_type").notNull().default(""),
    useCase: text("use_case").notNull().default(""),
    targetUrl: text("target_url").notNull().default(""),
    businessPriorities: text("business_priorities").notNull().default(""),
    existingResearch: text("existing_research").notNull().default(""),
    contextApprovedAt: timestamp("context_approved_at", { withTimezone: true }),
    relationshipsApprovedAt: timestamp("relationships_approved_at", { withTimezone: true }),
    /** stage skip flags + outdated markers */
    stageFlags: jsonb("stage_flags").$type<Record<string, { skipped?: boolean; outdated?: boolean; note?: string }>>().notNull().default({}),
    createdBy: text("created_by"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("projects_client_idx").on(t.clientId)],
);

export const targetPages = pgTable(
  "target_pages",
  {
    id: id(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    label: text("label").notNull().default(""),
    pageType: text("page_type").notNull().default("city_page"),
    isPrimary: boolean("is_primary").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("target_pages_project_url_uq").on(t.projectId, t.url)],
);

/* ------------------------------------------------------------------ */
/* Client entity set (derived from master, never modifies master)      */
/* ------------------------------------------------------------------ */

/** status: pending | approved | excluded | merged | rejected */
export const clientEntities = pgTable(
  "client_entities",
  {
    id: id(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    masterEntityId: text("master_entity_id").references(() => entities.id),
    name: text("name").notNull(),
    familyName: text("family_name").notNull().default("Unassigned"),
    definition: text("definition").notNull().default(""),
    parentClientEntityId: text("parent_client_entity_id"),
    level: text("level").notNull().default("generic"),
    role: text("role").notNull().default("primary"),
    applicabilityType: text("applicability_type").notNull().default("universal"),
    isAudienceConcept: boolean("is_audience_concept").notNull().default(false),
    status: text("status").notNull().default("pending"),
    source: text("source").notNull().default("master"), // master | manual | prompt_discovery | ai_suggestion | import | context_research
    sourceRefs: jsonb("source_refs").$type<string[]>().notNull().default([]),
    originalRef: text("original_ref").notNull().default(""),
    mergedIntoId: text("merged_into_id"),
    criticality: text("criticality").notNull().default("not_assessed"), // critical | important | supporting | not_assessed
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: text("approved_by"),
  },
  (t) => [
    uniqueIndex("client_entities_code_uq").on(t.clientId, t.code),
    index("client_entities_client_status_idx").on(t.clientId, t.status),
  ],
);

/** Full revision history of client entities (snapshot after every change). */
export const clientEntityVersions = pgTable(
  "client_entity_versions",
  {
    id: id(),
    clientEntityId: text("client_entity_id")
      .notNull()
      .references(() => clientEntities.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    action: text("action").notNull(), // created | edited | approved | excluded | restored | merged | ...
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    reason: text("reason").notNull().default(""),
    changedBy: text("changed_by"),
    createdAt: createdAt(),
  },
  (t) => [index("cev_entity_idx").on(t.clientEntityId)],
);

export const entityExclusions = pgTable(
  "entity_exclusions",
  {
    id: id(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    clientEntityId: text("client_entity_id")
      .notNull()
      .references(() => clientEntities.id, { onDelete: "cascade" }),
    masterEntityId: text("master_entity_id"),
    reason: text("reason").notNull().default(""),
    excludedBy: text("excluded_by"),
    createdAt: createdAt(),
    restoredAt: timestamp("restored_at", { withTimezone: true }),
    restoredBy: text("restored_by"),
  },
  (t) => [index("exclusions_client_idx").on(t.clientId)],
);

/** AI or system suggestions that would change approved data. Never auto-applied (Rule 7). */
export const entitySuggestions = pgTable(
  "entity_suggestions",
  {
    id: id(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // merge | remove | edit | duplicate_warning
    affectedEntityIds: jsonb("affected_entity_ids").$type<string[]>().notNull(),
    proposed: jsonb("proposed").$type<Record<string, unknown>>().notNull().default({}),
    reasoning: text("reasoning").notNull().default(""),
    source: text("source").notNull().default("ai"),
    status: text("status").notNull().default("pending"), // pending | accepted | rejected
    resolvedBy: text("resolved_by"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("suggestions_client_idx").on(t.clientId)],
);

/** Configurable exclusion & disambiguation dictionary (e.g. project names like "Marina"). */
export const disambiguationTerms = pgTable(
  "disambiguation_terms",
  {
    id: id(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    term: text("term").notNull(),
    treatment: text("treatment").notNull().default("exclude"), // exclude | project_name | map_to_entity
    mappedClientEntityId: text("mapped_client_entity_id").references(() => clientEntities.id),
    note: text("note").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("disambig_client_term_uq").on(t.clientId, t.term)],
);

/* ------------------------------------------------------------------ */
/* Decision framework & weighting                                      */
/* ------------------------------------------------------------------ */

export const decisionFrameworks = pgTable("decision_frameworks", {
  id: id(),
  clientId: text("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

/** status: draft | approved | superseded. Approved versions are immutable. */
export const decisionFrameworkVersions = pgTable(
  "decision_framework_versions",
  {
    id: id(),
    frameworkId: text("framework_id")
      .notNull()
      .references(() => decisionFrameworks.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    status: text("status").notNull().default("draft"),
    source: text("source").notNull().default("manual"),
    notes: text("notes").notNull().default(""),
    basedOnVersionId: text("based_on_version_id"),
    createdBy: text("created_by"),
    createdAt: createdAt(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: text("approved_by"),
  },
  (t) => [uniqueIndex("dfv_framework_version_uq").on(t.frameworkId, t.version)],
);

export const decisionVariables = pgTable(
  "decision_variables",
  {
    id: id(),
    frameworkVersionId: text("framework_version_id")
      .notNull()
      .references(() => decisionFrameworkVersions.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    definition: text("definition").notNull().default(""),
    /** fixed percentage, e.g. 16.00 */
    weight: numeric("weight", { precision: 6, scale: 2 }).notNull(),
    inclusionCriteria: text("inclusion_criteria").notNull().default(""),
    exclusionCriteria: text("exclusion_criteria").notNull().default(""),
    examples: text("examples").notNull().default(""),
    weightReason: text("weight_reason").notNull().default(""),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [uniqueIndex("dv_version_code_uq").on(t.frameworkVersionId, t.code)],
);

/** value: yes | no | unreviewed. reviewed = user confirmed (AI suggestions start unreviewed by user). */
export const entityVariableMappings = pgTable(
  "entity_variable_mappings",
  {
    id: id(),
    frameworkVersionId: text("framework_version_id")
      .notNull()
      .references(() => decisionFrameworkVersions.id, { onDelete: "cascade" }),
    clientEntityId: text("client_entity_id")
      .notNull()
      .references(() => clientEntities.id, { onDelete: "cascade" }),
    variableId: text("variable_id")
      .notNull()
      .references(() => decisionVariables.id, { onDelete: "cascade" }),
    value: text("value").notNull().default("unreviewed"),
    reason: text("reason").notNull().default(""),
    source: text("source").notNull().default("manual"), // ai | manual | import | manual_ai_import | carried_over
    userReviewed: boolean("user_reviewed").notNull().default(false),
    updatedBy: text("updated_by"),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("evm_uq").on(t.frameworkVersionId, t.clientEntityId, t.variableId),
    index("evm_entity_idx").on(t.clientEntityId),
  ],
);

/** Deterministic calculation output per framework version (never computed by AI). */
export const entityWeightResults = pgTable(
  "entity_weight_results",
  {
    id: id(),
    frameworkVersionId: text("framework_version_id")
      .notNull()
      .references(() => decisionFrameworkVersions.id, { onDelete: "cascade" }),
    clientEntityId: text("client_entity_id")
      .notNull()
      .references(() => clientEntities.id, { onDelete: "cascade" }),
    variableCount: integer("variable_count").notNull(),
    reviewedCount: integer("reviewed_count").notNull(),
    totalVariables: integer("total_variables").notNull(),
    variableCoverage: numeric("variable_coverage", { precision: 6, scale: 2 }).notNull(),
    weightedCoverage: numeric("weighted_coverage", { precision: 6, scale: 2 }).notNull(),
    isComplete: boolean("is_complete").notNull(),
    /** preliminary | approved */
    status: text("status").notNull().default("preliminary"),
    calculatedAt: timestamp("calculated_at", { withTimezone: true }).defaultNow().notNull(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("ewr_uq").on(t.frameworkVersionId, t.clientEntityId)],
);

export const entityPriorityBands = pgTable("entity_priority_bands", {
  id: id(),
  clientId: text("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  minPct: numeric("min_pct", { precision: 6, scale: 2 }).notNull(),
  sort: integer("sort").notNull().default(0),
});

/* ------------------------------------------------------------------ */
/* Prompts                                                             */
/* ------------------------------------------------------------------ */

export const importHistory = pgTable("import_history", {
  id: id(),
  workspaceId: text("workspace_id").notNull(),
  clientId: text("client_id"),
  projectId: text("project_id"),
  kind: text("kind").notNull(), // prompts | master_entities | approved_entities | variables | weightings | context | relationships | topics
  filename: text("filename").notNull().default(""),
  sheet: text("sheet").notNull().default(""),
  columnMapping: jsonb("column_mapping").$type<Record<string, string>>().notNull().default({}),
  totalRows: integer("total_rows").notNull().default(0),
  acceptedRows: integer("accepted_rows").notNull().default(0),
  rejectedRows: integer("rejected_rows").notNull().default(0),
  rejected: jsonb("rejected").$type<Array<{ row: number; reason: string; data: Record<string, unknown> }>>().notNull().default([]),
  summary: jsonb("summary").$type<Record<string, unknown>>().notNull().default({}),
  createdBy: text("created_by"),
  createdAt: createdAt(),
});

/**
 * mapping_status: unmapped | mapped | mapped_with_new | new_entity_only | requires_previous_context | ambiguous | no_relevant_entity | failed
 * duplicate_status: none | exact_duplicate | potential_overlap | kept | excluded
 */
export const prompts = pgTable(
  "prompts",
  {
    id: id(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    importId: text("import_id").references(() => importHistory.id),
    code: text("code").notNull(),
    rowNumber: integer("row_number"),
    keyword: text("keyword").notNull().default(""),
    promptText: text("prompt_text").notNull(),
    location: text("location").notNull().default(""),
    promptType: text("prompt_type").notNull().default("unknown"),
    source: text("source").notNull().default(""),
    targetUrl: text("target_url").notNull().default(""),
    persona: text("persona").notNull().default(""),
    notes: text("notes").notNull().default(""),
    normalized: text("normalized").notNull().default(""),
    duplicateOfId: text("duplicate_of_id"),
    duplicateStatus: text("duplicate_status").notNull().default("none"),
    mappingStatus: text("mapping_status").notNull().default("unmapped"),
    mappingReasoning: text("mapping_reasoning").notNull().default(""),
    mappingSource: text("mapping_source").notNull().default(""),
    reviewStatus: text("review_status").notNull().default("pending"), // pending | reviewed
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("prompts_project_code_uq").on(t.projectId, t.code),
    index("prompts_project_idx").on(t.projectId),
    index("prompts_norm_idx").on(t.projectId, t.normalized),
  ],
);

export const promptEntityMappings = pgTable(
  "prompt_entity_mappings",
  {
    id: id(),
    promptId: text("prompt_id")
      .notNull()
      .references(() => prompts.id, { onDelete: "cascade" }),
    clientEntityId: text("client_entity_id")
      .notNull()
      .references(() => clientEntities.id, { onDelete: "cascade" }),
    reasoning: text("reasoning").notNull().default(""),
    source: text("source").notNull().default("ai"),
    reviewStatus: text("review_status").notNull().default("pending"),
  },
  (t) => [uniqueIndex("pem_uq").on(t.promptId, t.clientEntityId)],
);

export const promptAttributeMappings = pgTable(
  "prompt_attribute_mappings",
  {
    id: id(),
    promptId: text("prompt_id")
      .notNull()
      .references(() => prompts.id, { onDelete: "cascade" }),
    clientEntityId: text("client_entity_id").references(() => clientEntities.id, { onDelete: "cascade" }),
    attributeName: text("attribute_name").notNull(),
    isNew: boolean("is_new").notNull().default(false),
    reasoning: text("reasoning").notNull().default(""),
    source: text("source").notNull().default("ai"),
  },
  (t) => [index("pam_prompt_idx").on(t.promptId)],
);

/** Named locations / project names detected in prompts (scope, not entities). */
export const promptContextTerms = pgTable(
  "prompt_context_terms",
  {
    id: id(),
    promptId: text("prompt_id")
      .notNull()
      .references(() => prompts.id, { onDelete: "cascade" }),
    term: text("term").notNull(),
    kind: text("kind").notNull().default("location"), // location | project_name | brand | other
    mappedClientEntityId: text("mapped_client_entity_id"),
  },
  (t) => [index("pct_prompt_idx").on(t.promptId)],
);

export const promptDuplicateCandidates = pgTable(
  "prompt_duplicate_candidates",
  {
    id: id(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    promptId: text("prompt_id")
      .notNull()
      .references(() => prompts.id, { onDelete: "cascade" }),
    otherPromptId: text("other_prompt_id")
      .notNull()
      .references(() => prompts.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // exact | overlap
    similarity: real("similarity").notNull().default(1),
    status: text("status").notNull().default("pending"), // pending | keep_both | excluded_duplicate
  },
  (t) => [uniqueIndex("pdc_uq").on(t.promptId, t.otherPromptId)],
);

/**
 * New entity candidates discovered from prompts or research.
 * status: pending | approved_entity | mapped_existing | approved_attribute | contextual_instance | rejected | regenerate_requested
 */
export const newEntityCandidates = pgTable(
  "new_entity_candidates",
  {
    id: id(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    definition: text("definition").notNull().default(""),
    familyName: text("family_name").notNull().default(""),
    suggestedAttributes: jsonb("suggested_attributes").$type<string[]>().notNull().default([]),
    relatedEntityIds: jsonb("related_entity_ids").$type<string[]>().notNull().default([]),
    reasonDistinct: text("reason_distinct").notNull().default(""),
    duplicateWarning: text("duplicate_warning").notNull().default(""),
    previouslyExcludedEntityId: text("previously_excluded_entity_id"),
    status: text("status").notNull().default("pending"),
    resolvedEntityId: text("resolved_entity_id"),
    resolutionNote: text("resolution_note").notNull().default(""),
    source: text("source").notNull().default("prompt_discovery"),
    createdAt: createdAt(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: text("resolved_by"),
  },
  (t) => [uniqueIndex("nec_client_name_uq").on(t.clientId, t.normalizedName)],
);

export const newEntityCandidatePrompts = pgTable(
  "new_entity_candidate_prompts",
  {
    candidateId: text("candidate_id")
      .notNull()
      .references(() => newEntityCandidates.id, { onDelete: "cascade" }),
    promptId: text("prompt_id")
      .notNull()
      .references(() => prompts.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.candidateId, t.promptId] })],
);

/** status: pending | approved | rejected */
export const newAttributeCandidates = pgTable(
  "new_attribute_candidates",
  {
    id: id(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    clientEntityId: text("client_entity_id").references(() => clientEntities.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    sourcePromptIds: jsonb("source_prompt_ids").$type<string[]>().notNull().default([]),
    status: text("status").notNull().default("pending"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("nac_uq").on(t.clientId, t.clientEntityId, t.normalizedName)],
);

/* ------------------------------------------------------------------ */
/* Context layer                                                        */
/* ------------------------------------------------------------------ */

export const contextSources = pgTable(
  "context_sources",
  {
    id: id(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    url: text("url").notNull().default(""),
    title: text("title").notNull().default(""),
    extractedText: text("extracted_text").notNull().default(""),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    verificationStatus: text("verification_status").notNull().default("unverified"), // unverified | verified | disputed
    sourceKind: text("source_kind").notNull().default("manual"), // manual | upload | website_extract | search_grounding
    createdAt: createdAt(),
  },
  (t) => [index("ctx_sources_project_idx").on(t.projectId)],
);

/**
 * Named contextual instances (e.g. MIHAN as an instance of Employment Hub).
 * verification_status: requires_verification | verified | unverified_manual | disputed
 * review_status: pending | approved | rejected
 */
export const contextInstances = pgTable(
  "context_instances",
  {
    id: id(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    clientEntityId: text("client_entity_id").references(() => clientEntities.id, { onDelete: "set null" }),
    contextType: text("context_type").notNull().default("geography"),
    name: text("name").notNull(),
    attributes: jsonb("attributes").$type<string[]>().notNull().default([]),
    relationship: text("relationship").notNull().default(""),
    applicability: text("applicability").notNull().default("requires_review"),
    verificationStatus: text("verification_status").notNull().default("requires_verification"),
    reviewStatus: text("review_status").notNull().default("pending"),
    source: text("source").notNull().default("manual"),
    notes: text("notes").notNull().default(""),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("ctx_inst_code_uq").on(t.projectId, t.code)],
);

export const contextInstanceSources = pgTable(
  "context_instance_sources",
  {
    contextInstanceId: text("context_instance_id")
      .notNull()
      .references(() => contextInstances.id, { onDelete: "cascade" }),
    sourceId: text("source_id")
      .notNull()
      .references(() => contextSources.id, { onDelete: "cascade" }),
    excerpt: text("excerpt").notNull().default(""),
  },
  (t) => [primaryKey({ columns: [t.contextInstanceId, t.sourceId] })],
);

/** applicability: applicable | conditional | not_applicable | requires_review */
export const entityContextApplicability = pgTable(
  "entity_context_applicability",
  {
    id: id(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    clientEntityId: text("client_entity_id")
      .notNull()
      .references(() => clientEntities.id, { onDelete: "cascade" }),
    applicability: text("applicability").notNull().default("requires_review"),
    reason: text("reason").notNull().default(""),
    source: text("source").notNull().default("manual"),
    userReviewed: boolean("user_reviewed").notNull().default(false),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("eca_uq").on(t.projectId, t.clientEntityId)],
);

/* ------------------------------------------------------------------ */
/* Relationships                                                       */
/* ------------------------------------------------------------------ */

export const entityRelationships = pgTable(
  "entity_relationships",
  {
    id: id(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    primaryEntityId: text("primary_entity_id")
      .notNull()
      .references(() => clientEntities.id),
    attribute: text("attribute").notNull().default(""),
    relationshipType: text("relationship_type").notNull().default("associated_with"),
    customType: text("custom_type").notNull().default(""),
    description: text("description").notNull().default(""),
    contextLabel: text("context_label").notNull().default(""),
    source: text("source").notNull().default("ai_suggestion"),
    signature: text("signature").notNull(),
    reviewStatus: text("review_status").notNull().default("pending"), // pending | approved | rejected
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("rel_code_uq").on(t.projectId, t.code),
    uniqueIndex("rel_signature_uq").on(t.projectId, t.signature),
  ],
);

export const relationshipEntities = pgTable(
  "relationship_entities",
  {
    relationshipId: text("relationship_id")
      .notNull()
      .references(() => entityRelationships.id, { onDelete: "cascade" }),
    clientEntityId: text("client_entity_id")
      .notNull()
      .references(() => clientEntities.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("supporting"),
  },
  (t) => [primaryKey({ columns: [t.relationshipId, t.clientEntityId] })],
);

export const relationshipPrompts = pgTable(
  "relationship_prompts",
  {
    relationshipId: text("relationship_id")
      .notNull()
      .references(() => entityRelationships.id, { onDelete: "cascade" }),
    promptId: text("prompt_id")
      .notNull()
      .references(() => prompts.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.relationshipId, t.promptId] })],
);

export const relationshipContexts = pgTable(
  "relationship_contexts",
  {
    relationshipId: text("relationship_id")
      .notNull()
      .references(() => entityRelationships.id, { onDelete: "cascade" }),
    contextInstanceId: text("context_instance_id")
      .notNull()
      .references(() => contextInstances.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.relationshipId, t.contextInstanceId] })],
);

/* ------------------------------------------------------------------ */
/* Topics                                                              */
/* ------------------------------------------------------------------ */

export const topicGenerationRuns = pgTable("topic_generation_runs", {
  id: id(),
  projectId: text("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  jobId: text("job_id"),
  frameworkVersionId: text("framework_version_id"),
  scope: jsonb("scope").$type<Record<string, unknown>>().notNull().default({}),
  createdBy: text("created_by"),
  createdAt: createdAt(),
});

/**
 * Topic hypotheses. Never SERP-validated inside this application.
 * review_status: candidate | approved_for_export | rejected | needs_review
 * consolidation_status: unique_candidate | potential_duplicate | potential_merge | parent_topic | child_topic | possible_section | requires_manual_serp_validation | merged_into | consolidated
 */
export const topics = pgTable(
  "topics",
  {
    id: id(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    runId: text("run_id"),
    relationshipId: text("relationship_id").references(() => entityRelationships.id, { onDelete: "set null" }),
    topicType: text("topic_type").notNull().default("generic"), // generic | context_specific
    primaryEntityId: text("primary_entity_id")
      .notNull()
      .references(() => clientEntities.id),
    attribute: text("attribute").notNull().default(""),
    broadTopic: text("broad_topic").notNull(),
    mediumTopic: text("medium_topic").notNull(),
    narrowTopic: text("narrow_topic").notNull(),
    topicDepth: text("topic_depth").notNull().default("focused"), // atomic | focused | cluster | hub
    searchIntent: text("search_intent").notNull().default("requires_review"),
    buyerStage: text("buyer_stage").notNull().default(""),
    contentGenre: text("content_genre").notNull().default(""),
    contentRole: text("content_role").notNull().default("requires_manual_validation"),
    targetUrl: text("target_url").notNull().default(""),
    anchorConcept: text("anchor_concept").notNull().default(""),
    contextLabel: text("context_label").notNull().default(""),
    reason: text("reason").notNull().default(""),
    relationshipSource: text("relationship_source").notNull().default(""),
    source: text("source").notNull().default("ai"),
    consolidationStatus: text("consolidation_status").notNull().default("unique_candidate"),
    reviewStatus: text("review_status").notNull().default("candidate"),
    parentTopicId: text("parent_topic_id"),
    sectionOfTopicId: text("section_of_topic_id"),
    mergedIntoId: text("merged_into_id"),
    lineage: jsonb("lineage").$type<string[]>().notNull().default([]),
    signature: text("signature").notNull(),
    isOutdated: boolean("is_outdated").notNull().default(false),
    version: integer("version").notNull().default(1),
    notes: text("notes").notNull().default(""),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("topics_code_uq").on(t.projectId, t.code),
    index("topics_project_idx").on(t.projectId),
    index("topics_signature_idx").on(t.projectId, t.signature),
  ],
);

export const topicEntities = pgTable(
  "topic_entities",
  {
    topicId: text("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    clientEntityId: text("client_entity_id")
      .notNull()
      .references(() => clientEntities.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("supporting"),
  },
  (t) => [primaryKey({ columns: [t.topicId, t.clientEntityId] })],
);

/** placement: h2 | h3 | faq | supporting_paragraph | comparison_section | existing_commercial_page | requires_review */
export const topicPrompts = pgTable(
  "topic_prompts",
  {
    topicId: text("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    promptId: text("prompt_id")
      .notNull()
      .references(() => prompts.id, { onDelete: "cascade" }),
    placement: text("placement").notNull().default("requires_review"),
    suggestedDestination: text("suggested_destination").notNull().default(""),
  },
  (t) => [primaryKey({ columns: [t.topicId, t.promptId] })],
);

export const topicContexts = pgTable(
  "topic_contexts",
  {
    topicId: text("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    contextInstanceId: text("context_instance_id")
      .notNull()
      .references(() => contextInstances.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.topicId, t.contextInstanceId] })],
);

export const topicTargetPages = pgTable(
  "topic_target_pages",
  {
    id: id(),
    topicId: text("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    context: text("context").notNull().default(""),
    anchorConcept: text("anchor_concept").notNull().default(""),
    isPrimary: boolean("is_primary").notNull().default(false),
  },
  (t) => [uniqueIndex("ttp_uq").on(t.topicId, t.url)],
);

/** Consolidation suggestion groups. status: pending | resolved */
export const topicClusters = pgTable(
  "topic_clusters",
  {
    id: id(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    kind: text("kind").notNull(), // exact_duplicate | near_duplicate | shared_intent | parent_child | possible_section | geographic_duplicate | generic_across_contexts
    similarity: real("similarity").notNull().default(0),
    method: text("method").notNull().default("lexical"), // lexical | embedding | ai
    reasoning: text("reasoning").notNull().default(""),
    proposedTopic: jsonb("proposed_topic").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").notNull().default("pending"),
    resolution: text("resolution").notNull().default(""),
    resultTopicId: text("result_topic_id"),
    createdAt: createdAt(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: text("resolved_by"),
  },
  (t) => [uniqueIndex("tc_code_uq").on(t.projectId, t.code)],
);

export const topicClusterMembers = pgTable(
  "topic_cluster_members",
  {
    clusterId: text("cluster_id")
      .notNull()
      .references(() => topicClusters.id, { onDelete: "cascade" }),
    topicId: text("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("member"), // member | parent | child
  },
  (t) => [primaryKey({ columns: [t.clusterId, t.topicId] })],
);

export const topicReviewHistory = pgTable(
  "topic_review_history",
  {
    id: id(),
    topicId: text("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    changedBy: text("changed_by"),
    createdAt: createdAt(),
  },
  (t) => [index("trh_topic_idx").on(t.topicId)],
);

/* ------------------------------------------------------------------ */
/* System                                                              */
/* ------------------------------------------------------------------ */

export const applicationSettings = pgTable(
  "application_settings",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: jsonb("value").$type<unknown>().notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.key] })],
);

/**
 * Batch AI jobs. status: queued | processing | completed | partially_completed | failed | cancelled
 */
export const aiGenerationJobs = pgTable(
  "ai_generation_jobs",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull(),
    clientId: text("client_id"),
    projectId: text("project_id"),
    operation: text("operation").notNull(),
    mode: text("mode").notNull().default("missing_only"), // full | selected | missing_only | retry_failed | regenerate_selected
    status: text("status").notNull().default("queued"),
    totalRecords: integer("total_records").notNull().default(0),
    processedRecords: integer("processed_records").notNull().default(0),
    successfulRecords: integer("successful_records").notNull().default(0),
    failedRecords: integer("failed_records").notNull().default(0),
    retryCount: integer("retry_count").notNull().default(0),
    batchSize: integer("batch_size").notNull().default(20),
    params: jsonb("params").$type<Record<string, unknown>>().notNull().default({}),
    inputVersion: text("input_version").notNull().default(""),
    errorLog: jsonb("error_log").$type<Array<{ at: string; batch?: number; message: string }>>().notNull().default([]),
    provider: text("provider").notNull().default(""),
    model: text("model").notNull().default(""),
    cancelRequested: boolean("cancel_requested").notNull().default(false),
    lockedBy: text("locked_by"),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    createdBy: text("created_by"),
    createdAt: createdAt(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [index("jobs_status_idx").on(t.status), index("jobs_project_idx").on(t.projectId)],
);

/** status: pending | processing | completed | failed */
export const aiJobBatches = pgTable(
  "ai_job_batches",
  {
    id: id(),
    jobId: text("job_id")
      .notNull()
      .references(() => aiGenerationJobs.id, { onDelete: "cascade" }),
    batchIndex: integer("batch_index").notNull(),
    recordIds: jsonb("record_ids").$type<string[]>().notNull(),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error").notNull().default(""),
    inputHash: text("input_hash").notNull().default(""),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("batches_job_index_uq").on(t.jobId, t.batchIndex)],
);

/** Response cache keyed by operation+prompt-version+input hash, to avoid paying twice for identical input. */
export const aiResponseCache = pgTable("ai_response_cache", {
  inputHash: text("input_hash").primaryKey(),
  operation: text("operation").notNull(),
  promptVersion: text("prompt_version").notNull(),
  output: jsonb("output").$type<unknown>().notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  createdAt: createdAt(),
});

export const aiUsageLogs = pgTable(
  "ai_usage_logs",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull(),
    jobId: text("job_id"),
    operation: text("operation").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    success: boolean("success").notNull(),
    cached: boolean("cached").notNull().default(false),
    error: text("error").notNull().default(""),
    durationMs: integer("duration_ms").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("usage_ws_idx").on(t.workspaceId, t.createdAt)],
);

export const exportJobs = pgTable("export_jobs", {
  id: id(),
  workspaceId: text("workspace_id").notNull(),
  projectId: text("project_id"),
  kind: text("kind").notNull(),
  filename: text("filename").notNull(),
  createdBy: text("created_by"),
  createdAt: createdAt(),
});

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: id(),
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull().default(""),
    entityId: text("entity_id").notNull().default(""),
    clientId: text("client_id"),
    projectId: text("project_id"),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("audit_ws_idx").on(t.workspaceId, t.createdAt)],
);

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull().default(0),
});
