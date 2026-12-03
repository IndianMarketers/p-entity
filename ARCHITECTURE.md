# Architecture

## Application structure

```
src/
  app/                      Next.js App Router (UI pages + route handlers)
    (app)/                  authenticated shell: dashboard, clients, projects, libraries, settings
    (app)/p/[projectId]/    project workspace modules (entities, variables, weighting, prompts,
                            context, relationships, topics, review, coverage, exports)
    api/rpc                 single authenticated action endpoint (Zod-validated actions)
    api/upload/parse        in-memory XLSX/CSV/TXT/MD/JSON parsing for imports
    api/export              workbook / single sheet / rejected-rows downloads
    api/auth/*              login / logout
    api/select-project      remembers the active client/project workspace
  components/               UI kit, DataTable, AI panel, import wizard, charts, topic table
  db/schema.ts              Drizzle schema (single source of truth); drizzle/ = SQL migrations
  lib/
    calc/weighting.ts       deterministic weighting maths (no AI)
    ai/providers.ts         OpenAI / Gemini / Anthropic / Ollama abstraction (fetch, server-only)
    ai/operations.ts        16 modular AI operations: versioned prompts + Zod output schemas
    import/                 parsers + import specs (flexible column aliases)
    security/               SSRF-safe fetch, spreadsheet formula-injection guard
  server/
    access.ts               workspace / client / project authorisation, audit log
    session.ts              DB-backed sessions, local or Supabase credential check
    rpc.ts                  action registry (schema + handler per action)
    jobs.ts                 batch job runner, manual structured import
    ai/handlers.ts          per-operation input builders + validated appliers
    services/*              business logic per module (used by RPC, pages, tests, scripts)
scripts/                    migrate, seed, demo seed, create-user, worker, e2e smoke
tests/                      Vitest suites on in-memory PostgreSQL (PGlite)
```

The services take a `Ctx` (`{ db, userId, workspaceId, role }`). That keeps them independent of HTTP, so the same functions serve route handlers, server components, the worker, scripts and tests.

## Three-layer data model

| Layer | Tables | Notes |
| --- | --- | --- |
| 1 Core methodology | (code) | Calculations, validation and workflow are industry-agnostic. |
| 2 Industry configuration | `industries` (journey stages, content genres), `entity_libraries`, `entity_library_versions`, `entity_families`, `entities`, `entity_attributes`, `entity_aliases` | Reused across clients. Published versions are immutable. |
| 3 Client & project context | `clients`, `business_profiles`, `client_documents`, `client_entities`, `client_entity_versions`, `entity_exclusions`, `entity_suggestions`, `disambiguation_terms`, `decision_frameworks`, `decision_framework_versions`, `decision_variables`, `entity_variable_mappings`, `entity_weight_results`, `entity_priority_bands`, `projects`, `target_pages`, `prompts`, `prompt_*`, `new_entity_candidates`, `new_attribute_candidates`, `context_*`, `entity_context_applicability`, `entity_relationships`, `relationship_*`, `topics`, `topic_*` | The client entity set is derived from a master version and never writes back to it. |

### Key relationships

- `clients.workspace_id → workspaces`. Every client-scoped and project-scoped row hangs off a client, which gives tenant isolation.
- `client_entities.master_entity_id → entities`. This is traceability to the master. `merged_into_id` records explicit merges.
- `entity_variable_mappings (framework_version_id, client_entity_id, variable_id)` is unique and holds `yes / no / unreviewed`, the reason, the source and `user_reviewed`.
- `entity_weight_results (framework_version_id, client_entity_id)` holds deterministic results per framework version, so historical scores stay with their version.
- `prompt_entity_mappings`, `prompt_attribute_mappings` and `prompt_context_terms` form the normalised many-to-many prompt analysis.
- `entity_relationships` plus `relationship_entities (role primary|supporting)`, `relationship_prompts` and `relationship_contexts`. A unique `signature` per project prevents duplicate relationships.
- `topics` plus `topic_entities`, `topic_prompts (placement)`, `topic_contexts` and `topic_target_pages`. `lineage` and `merged_into_id` record consolidation, and `topic_review_history` keeps a snapshot per change.
- `topic_clusters` / `topic_cluster_members` hold consolidation suggestions and the user's decisions.

Stable UUID primary keys sit alongside human-readable codes (`E001`, `V1`, `P0001`, `C001`, `R0001`, `T0001`, `G0001`). The AI only ever sees the codes, which are resolved and validated server-side. jsonb is used only for supplementary metadata: profile data, import summaries, error logs and snapshots.

## AI processing architecture

1. **Operations** (`lib/ai/operations.ts`): 16 operations, each with a dedicated system instruction, shared non-negotiable rules (untrusted data, no invented facts/URLs/SEO metrics, no prompt-frequency-as-demand, approved IDs only), a version, an example and a Zod output schema.
2. **Handlers** (`server/ai/handlers.ts`): for each operation,
   - `listRecords(mode)`: missing only, full, selected, regenerate selected, retry failed;
   - `buildInput(recordIds)`: a compact ID-referenced payload in `<data>` tags (untrusted content is wrapped and closing tags are neutralised);
   - `apply(output)`: validates every ID, rejects unknown or unapproved IDs, never overwrites user-reviewed or approved data, and writes idempotently (upserts on natural keys).
3. **Providers** (`lib/ai/providers.ts`): `generateStructured`, `generateEmbeddings`, `checkConnectivity` and provider status. It uses `fetch` only, with no SDKs, and reads keys from `process.env` on the server.
4. **Manual import**: `ai.manualPrompt` produces the identical system + user prompt for one batch. `ai.manualApply` validates the pasted JSON with the same schema and runs the same `apply`, labelled `manual_ai_import`.

| # | Operation | Writes to |
| --- | --- | --- |
| 1 | business_context | `business_profiles` (draft) |
| – | entity_families | `entity_families` (draft library) |
| 2 | entity_library | `entities` (draft library) or `new_entity_candidates` (client mode) |
| 3 | attribute_generation | `entity_attributes` (status pending) |
| 4 | entity_dedup | `entity_suggestions` (never auto-applied) |
| 5 | decision_variables | new draft `decision_framework_versions` |
| 6 | variable_mapping | `entity_variable_mappings` (user_reviewed = false), then deterministic recalculation |
| 7–9 | prompt_mapping (entity mapping + new entity detection + attribute discovery in one structured call, validated per section) | `prompt_*`, `new_entity_candidates`, `new_attribute_candidates` |
| – | new_entity_refine ("request regeneration") | the candidate (back to pending) |
| 10 | context_candidates | `context_instances` (requires verification) and sources only from supplied or grounded URLs |
| 11 | context_applicability | `entity_context_applicability` (unconfirmed) |
| 12 | relationship_generation | `entity_relationships` (pending) |
| 13 | topic_generation | `topics` (candidate) |
| 14 | prompt_topic_association | `topic_prompts` |
| 15 | topic_consolidation | `topic_clusters` classification and reasoning only |
| 16 | intent_routing | intent, stage and destination of non-approved topics |

Embeddings, when the provider supports them, feed `consolidation.compute`. Otherwise it falls back to text normalisation, Jaccard token similarity, entity-set overlap and location-stripped comparison for geographic duplicates.

## Job execution mechanism

- `createJob` authorises the scope, lists records for the chosen mode, enforces the maximum records per job, asks for confirmation on large jobs and rejects duplicate active jobs. It then persists the job and its `ai_job_batches`. The HTTP request only enqueues.
- The runner (`tick` / `processJob`) claims a job with a lock (`locked_by`, `locked_at`). Locks older than 5 minutes are reclaimed, which makes jobs resumable. It processes batches with configurable concurrency.
- Per batch: build the input, hash it (operation, version, provider, model and prompt) and **check `ai_response_cache`**. On a miss it calls the provider, extracts the JSON and validates it with Zod. Failures are retried with exponential backoff (longer on HTTP 429), up to `maxRetries`, and every call is logged in `ai_usage_logs`.
- **Idempotency:** the batch is applied inside a transaction that first checks `applied_at`, and `applied_at` is set in that same transaction. Retrying or resuming never re-applies a batch, and handler writes are upserts.
- Cancellation is checked before each batch. An optional per-job token limit stops the job. Final states are `completed`, `partially_completed`, `failed` or `cancelled`. **Retry failed / resume** resets only failed or unfinished batches.
- Runner hosts: in-process (`JOB_RUNNER=inprocess`, started lazily by the first authenticated request) or `npm run worker` for PostgreSQL deployments.

## Versioning logic

| Object | Versioning |
| --- | --- |
| Master entity library | `entity_library_versions`: draft (editable) → published (immutable). New edits go into a new draft copied from any version. |
| Client entities | `version` counter plus a full snapshot in `client_entity_versions` for every action (created, edited, approved, excluded, restored, merged, attribute added, weighting approved). Exclusions are also kept in `entity_exclusions` (restorable). |
| Business profile | `business_profiles` versions: draft → approved → superseded. |
| Decision framework | `decision_framework_versions`: draft → approved (fixed) → superseded. Mappings and results are keyed by version. Carrying mappings into a new version is an explicit action and the carried values must be re-confirmed. |
| Weighting results | Recalculated on every mapping change. Status `preliminary` until approved. Any change resets it to preliminary. |
| Topics | `version` plus `topic_review_history`. Consolidation creates a new topic and keeps the originals (`merged_into_id`, `lineage`). Regeneration supersedes candidates and never touches approved ones. |
| Downstream invalidation | Context changes after approval clear `context_approved_at` and flag context-specific topics `is_outdated`. Relationship edits flag dependent topics. Stage statuses show **Outdated**. |

## Security model

- **Authentication:** DB-backed sessions (random 256-bit token; only an HMAC-SHA256 of it is stored), httpOnly + SameSite=Lax cookies, `Secure` in production. Passwords use scrypt. Supabase Auth is optional. `AUTH_SECRET` is mandatory in production, and the app refuses to run with the placeholder.
- **Authorisation:** every service call goes through `loadClient` / `loadProject`, which check the workspace, role (viewer = read-only) and `client_access` for restricted members. Other workspaces get "not found" so that existence is not leaked.
- **CSRF:** a same-origin check on all state-changing routes, plus SameSite cookies.
- **Rate limits:** DB-backed rate limits on login, uploads and AI endpoints.
- **Input validation:** Zod on every RPC action, upload type and size limits, and imports treated as untrusted data.
- **AI safety:** untrusted content is wrapped in `<data>`, prompts carry explicit instructions to ignore embedded commands, outputs are schema-validated, IDs are validated, and AI-proposed URLs are discarded unless they came from supplied sources or provider grounding.
- **Website extraction:** http/https only, default ports, no credentials in URLs, DNS resolution with private/loopback/link-local/metadata IP blocking, redirects re-validated, timeout and size cap, robots.txt honoured, no auth or anti-bot bypass.
- **Exports:** CSV cells starting with `= + - @ TAB CR` are prefixed with `'`.
- **Secrets:** environment only, never sent to the client or stored in the database. `.env*` is git-ignored and `.env.example` contains placeholders only.
- **Audit:** `audit_logs` records every significant action (who, what, scope).
- **Optional database RLS** for Supabase deployments: `sql/supabase-rls.sql`.

## Deployment considerations

See [DEPLOYMENT.md](DEPLOYMENT.md). In short: Next.js runs on Vercel (or any Node host) with PostgreSQL/Supabase through `DATABASE_URL`, and a long-running `npm run worker` on a separate host handles AI jobs, because serverless functions must not run long jobs.
