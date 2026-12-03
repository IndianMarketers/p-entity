# Development status

_Last updated: 2026-12-03_

## Completed modules (implemented and verified)

| Phase | Module | Verification |
| --- | --- | --- |
| 1 Foundation | Next.js 16 App Router + TypeScript + Tailwind 4, Drizzle schema (62 tables), SQL migrations, embedded PostgreSQL (PGlite) + node-postgres path, DB-backed auth (local / Supabase), roles and client-level access, app shell (collapsible sidebar, client/project switcher, dark mode), reusable DataTable (sticky headers, search, sort, column visibility, pagination, filters, bulk selection, inline editing), import wizard, export foundations, audit log, rate limits | typecheck, build, unit + E2E |
| 2 Entity intelligence | Business Context Profile (form, documents, SSRF-safe website extraction, AI/manual extraction, versioned approval), industries (journey / genres as data), libraries with immutable published versions and draft editing, master import with original IDs, client entity set derivation, approve/exclude/restore/merge/edit, revision history, AI suggestions queue, approved/exclusion list imports, count reconciliation, disambiguation dictionary | `workflow.test.ts`, `import.test.ts`, E2E |
| 3 Weighting | Versioned frameworks, templates as data (HOABL reference, restaurant illustrative), live 100% total, explicit normalisation, approval gate, AI or manual Yes/No mapping, deterministic calculations, preliminary vs approved, confirm-AI-values step, carry-over between versions, priority bands, distribution chart, matrix import | `weighting.test.ts` (40% / 43% / 52% examples), E2E |
| 4 Prompts | XLSX/CSV/paste import with flexible mapping, row preservation, exact/overlap duplicate flags, user-controlled dedup, batched semantic mapping, new entity / attribute queues with all resolution actions, context-dependent and ambiguous handling, project-name handling | 2,000-row import test, workflow test, E2E |
| 5 Context | Context instances (any context type), sources with verification states, link sources, applicability (AI + manual, confirmation), context layer approval and outdated propagation, context research import, AI candidates with URL whitelisting / optional Gemini grounding | workflow + import tests |
| 6 Topics | Relationship generation (batched, weight-ordered, family-scoped), manual/import relationships, approval layer, filtered relationship graph; topic generation (broad/medium/narrow, generic vs context-specific, ID validation), prompt-to-topic association with placements, intent routing, target pages / anchors, manual topics, scoped supersede-and-regenerate, consolidation (embeddings or lexical/entity/geographic fallback, AI classification, keep/merge/child/section/reject/restore with lineage) | workflow test, E2E |
| 7 Reporting | Agency + project dashboards, 12-stage workflow stepper with skip/outdated, coverage dashboard (definitions as specified) with 7 charts, 14-sheet workbook with live weighting formulas and blank manual SEO sheet, per-sheet CSV/XLSX, rejected-row downloads, export/import history | workbook test (formula, % format, blank SEO columns), E2E |
| AI engine | 16 versioned operations, provider abstraction (OpenAI, Gemini, Anthropic, Ollama), embeddings, connectivity check, manual structured import fallback, batch jobs (batching, concurrency, backoff, retry/resume, cancellation, idempotency, caching, token limits, large-job confirmation, usage logging) | `jobs.test.ts` with a mocked OpenAI-compatible endpoint |
| Docs | README, ARCHITECTURE, METHODOLOGY, DEPLOYMENT, this file, `.env.example`, `sql/supabase-rls.sql` | — |

## Testing status

- `npm test`: **55 tests passing** (weighting, workflow/rules, imports, security/isolation, job runner).
- `npm run e2e` against `npm run dev`: **all checks passing**. It covers login, 401/CSRF, the full HOABL demo journey through the live HTTP API up to approved topics, rendering of every page, the workbook download and the 404 for foreign projects.
- `npm run typecheck` and `npm run build` are clean.
- Manual visual check in the browser at desktop, 800 px and 375 px (mobile) widths, in dark mode.

## Known limitations and items not verified

- **Live AI providers were not called.** No API key was available. The OpenAI-compatible path is verified with a mocked endpoint (including 429 retry). The Gemini, Anthropic and Ollama request formats follow their public APIs but are **untested against the live services**. Run **Settings → Test connectivity** after adding a key.
- **Supabase Auth mode, the external PostgreSQL (`DATABASE_URL`) path and the external worker** are implemented but were only exercised with embedded PGlite. The Drizzle schema and migrations are standard PostgreSQL.
- **Gemini search grounding** for context research is implemented but untested.
- The real HOABL workbooks (220 master entities, 30 exclusions, 190 approved) were not available. Import and reconciliation are implemented and tested on synthetic data.
- Prompt overlap detection uses lexical similarity (O(n²) up to 4,000 prompts per project). Embedding-based prompt overlap is not implemented; embeddings are used for topic consolidation.
- The relationship graph is a deliberately simple filtered radial SVG (max 25 relationships / 40 nodes).
- PGlite allows **one process at a time**. Stop the server before running migrate/seed scripts locally.
- There is no ESLint configuration. Code quality is enforced by `tsc --noEmit` and tests.
- Viewers see edit controls in some tables; the server rejects their writes with a "read-only" message.
- Login is rate-limited to 10 attempts per 5 minutes per IP and per email, so repeated E2E runs need a pause.

## Technical decisions

| Decision | Reason |
| --- | --- |
| Embedded PGlite by default, `DATABASE_URL` for Postgres/Supabase | Real PostgreSQL with zero installation or cost locally; the same Drizzle schema and migrations deploy to Supabase. |
| Single `/api/rpc` action endpoint with a Zod schema per action | Centralised authentication, CSRF and rate-limit handling; little boilerplate; strict validation. |
| Services take a `Ctx` | The same business logic serves pages, API, worker, scripts and tests. |
| Hand-rolled accessible UI kit instead of the shadcn CLI | No interactive generator, fewer dependencies; same API style (Button, Dialog, Tabs, ...). |
| AI via `fetch`, no SDKs | Smaller surface, server-only, uniform retry and usage handling across 4 providers. |
| Prompt mapping, new entity detection and attribute discovery as one structured operation with three validated sections | One AI call per prompt batch (cost), while each section is validated and stored separately. |
| Human-readable codes (`E001`, `P0001`, `R0001`, `T0001`) given to the AI | Prevents the AI from inventing names; every code is resolved and validated server-side. |
| Response cache keyed by operation version, provider, model and input | Unchanged inputs are never charged twice. |

## External dependencies

next, react, drizzle-orm, @electric-sql/pglite, pg, zod, exceljs, papaparse, recharts, lucide-react, clsx, tailwind-merge; dev: typescript 5, tailwindcss 4, drizzle-kit, tsx, vitest. All are open source; none is paid.

## Pending / suggested next steps

1. Add an AI key in a staging environment and run each operation once on the HOABL demo, so prompt templates can be tuned on real outputs.
2. Import the real HOABL master workbook and exclusion list, and review the reconciliation report.
3. Decide on hosting (Vercel + Supabase + worker host) and apply `sql/supabase-rls.sql`.
