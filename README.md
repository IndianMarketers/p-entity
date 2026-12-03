# P-Entity Intelligence Engine

Internal web application for **Indian Marketers** that automates the P-Entity Framework — entity-based content research — from business understanding up to **topic hypotheses, preliminary semantic consolidation and Excel export**.

```
Industry → Business → Entity Universe → Attributes → Decision Variables → Entity Weighting
→ Prompt-Based Entity Discovery → Location / Business Context → Relationships
→ Topic Hypotheses → Semantic Consolidation → Final Topic Export
```

The application stops before SEO validation. Google SERP extraction, SEMrush, search volumes, content-gap audits, writing and publishing stay manual. Every topic it produces is an **unvalidated research candidate**. See [METHODOLOGY.md](METHODOLOGY.md) for the rules the application enforces.

---

## Prerequisites

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | 22 or later (developed on 22.23) | `process.loadEnvFile` is used by the CLI scripts |
| npm | 10 or later | |
| PostgreSQL | optional | Leave it out for local use: the app ships with **embedded PostgreSQL (PGlite)**. You can also point it at any PostgreSQL or Supabase database. |
| AI API key | optional | OpenAI, Gemini, Anthropic or a local Ollama. Everything except "Run with AI" works without one. |

A ChatGPT, Claude or Gemini **consumer subscription does not give you API access**. The app never automates those chat products through a browser.

## Local installation

```bash
npm install
```

```bash
cp .env.example .env.local
```

Edit `.env.local`:

- `AUTH_SECRET`: a long random string (`openssl rand -base64 48`).
- `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`: the first admin account. The password must be at least 10 characters and must not be the placeholder.
- Optionally `AI_PROVIDER` plus the matching key (see [AI providers](#configuring-ai-providers)).

## Database setup and migrations

By default the data lives in `./data/pglite`, a real PostgreSQL engine compiled to WASM that needs no installation.

```bash
npm run db:migrate
```

```bash
npm run db:seed
```

`db:seed` creates the workspace, the admin user and three industry configurations (Real Estate, Restaurant & Dining, Financial Services). Optionally, load the clearly labelled demonstration dataset (HOABL / Nagpur, Barbeque Nation / Connaught Place, Financial Services / SIP):

```bash
npm run db:demo
```

> **Stop the dev server before running migrate/seed scripts when you use PGlite.** An embedded database must only be opened by one process at a time.

To use PostgreSQL or Supabase instead, set `DATABASE_URL` and run the same commands. After a schema change, run `npm run db:generate` to create a new SQL migration in `drizzle/`.

## Authentication setup

- `AUTH_MODE=local` (default): users are stored in the database with scrypt password hashes, and sessions are httpOnly cookies backed by the database. Admins add members in **Settings → Team & access**, or from the command line:
  ```bash
  NEW_USER_PASSWORD='a-strong-password' npm run user:create -- person@agency.com "Full Name" editor
  ```
- `AUTH_MODE=supabase`: credentials are verified by Supabase Auth (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`). The user must also be added as a workspace member in the app, with no password.
- Roles are `owner`, `admin`, `editor`, `viewer` (read-only) and `restricted` (can only see the clients an admin grants).

## Starting the application

```bash
npm run dev
```

Open http://localhost:3000 and sign in with the seed admin. For a production build:

```bash
npm run build
```

```bash
npm run start
```

## The job worker

AI operations run as **batch jobs** (queued → processing → completed / partially completed / failed / cancelled). They support retries, exponential backoff, resume, cancellation and idempotent batches.

- **Local, with PGlite (default):** `JOB_RUNNER=inprocess`. The Next.js server runs queued jobs itself, so nothing extra needs to start.
- **With PostgreSQL / deployed:** set `JOB_RUNNER=external` and run a worker next to the web app:
  ```bash
  npm run worker
  ```

## Configuring AI providers

Set these in `.env.local`. Only the selected provider needs a key, and keys never leave the server.

| `AI_PROVIDER` | Required | Default model |
| --- | --- | --- |
| `groq` | `GROQ_API_KEY` (free tier at console.groq.com) | `openai/gpt-oss-120b` (no embeddings: similar-topic search uses the text fallback) |
| `openai` | `OPENAI_API_KEY` (optional `OPENAI_BASE_URL`) | `gpt-4.1-mini` |
| `gemini` | `GEMINI_API_KEY` | `gemini-2.5-flash` |
| `anthropic` | `ANTHROPIC_API_KEY` | `claude-sonnet-5-5` |
| `ollama` | `OLLAMA_BASE_URL` (local, free) | `llama3.1` |
| `none` | – | manual import only |

`AI_MODEL` overrides the model. **Settings → AI provider & limits** lets admins choose the provider and model, and set batch size, concurrency, retries, maximum records per job, a per-job token limit, the large-job confirmation threshold and the consolidation thresholds. **Test connectivity** sends a tiny request to check the setup. The usage tab shows requests and tokens; no monetary cost is estimated because pricing is not configured.

**Without an API key**, every AI panel offers **Manual AI import**. It shows the exact versioned system instruction and the structured input batch. You paste them into an AI tool you are licensed to use, then paste the JSON reply back. The reply goes through the same schema and ID validation as live jobs and is stored as `manual_ai_import`, never presented as an AI result produced by the application.

`RESEARCH_PROVIDER=gemini_grounding` enables Google Search grounding for context research, if your Gemini key supports it. Otherwise context proposals are labelled *Requires Verification*, and any URL that does not appear in your own sources is discarded.

## Importing your first entity library

1. **Industry Libraries → New library**: pick an industry and create a draft v1.
2. Fill it in one of three ways:
   - **Import workbook** (XLSX/CSV, with sheet selection, flexible column mapping, preview and row-level errors), or
   - **Propose entity families**, then **Generate entities per family** (AI or manual import), or
   - **Add entity** by hand.
3. **Publish version**. It becomes an immutable master library.
4. On the client page, go to **Entity set source → Derive entities**. This creates the client's own set as *Pending review*.
5. In **Entity Master**, approve, exclude, merge or edit the entities, then **Approve entity set**. Exclusion lists and approved lists can also be imported, and count reconciliation flags any mismatch, for example 220 master entities against 30 exclusions against 190 approved.

## Using the app (the short version)

1. **Clients → New client**, then **New project** (a city, outlet or product category).
2. Pick the project in the box at the top.
3. Follow the **10 numbered steps** in the left menu. A green tick means done and an orange "!" means it needs your review. Each page opens with a "what to do here" box and a **Next** button.

| # | Step | What you do |
|---|---|---|
| 1 | Business profile | Describe the client, then approve |
| 2 | Entities | Approve the list of concepts |
| 3 | Decision factors | Set what matters, with weights totalling 100%, then approve |
| 4 | Score entities | Mark Yes / No per factor; the app calculates the score |
| 5 | Prompts *(optional)* | Import your keyword/question sheet and review the new suggestions |
| 6 | Location / context *(optional)* | Mark what applies locally, then approve |
| 7 | Relationships | Approve connections between entities |
| 8 | Generate topics | One click |
| 9 | Review & approve | Merge similar topics and approve the good ones |
| 10 | Results & export | Download the Excel workbook |

**AI buttons:** every AI step has one button. With an API key it runs automatically. Without one it says "(copy & paste)": copy the prompt, paste it into ChatGPT, Claude or Gemini, paste the answer back, and click **Save result**. Imports, manual adds and advanced options are under **More** or **Options** on each page.

## Running automated tests

```bash
npm test
```

This runs 55 tests on in-memory PostgreSQL: the weighting maths, entity, prompt, context, topic, import/export, job runner, security and isolation rules.

End-to-end smoke test against a running server (it logs in, drives the HOABL demo workflow through the real HTTP API, renders every page and downloads the workbook):

```bash
npm run e2e
```

The E2E test needs a server started with `npm run dev` and the demo data loaded. It uses `SEED_ADMIN_*` from `.env.local`. Login is rate-limited to 10 attempts per 5 minutes, so wait between repeated runs.

```bash
npm run typecheck
```

## Exporting results

Go to **Exports** (or the **Export workbook** button on Topic Review) to download a 14-sheet XLSX:

Project Overview, Master Entities, Approved Entities, Decision Variables, Entity Weighting (live formulas), Prompt Mapping, New Entity Review, Context Mapping, Entity Relationships, Topic Universe, Topic Consolidation, Final Topics, Manual SEO Validation (blank columns for the SEO team) and Definitions & Guide.

Every sheet is also available on its own as CSV (protected against formula injection) or XLSX. Rejected import rows can be downloaded from the import summary or from the import history.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| AI jobs fail with `UNABLE_TO_VERIFY_LEAF_SIGNATURE` | Antivirus HTTPS scanning (for example Avast) is intercepting traffic. Start the app from a normal terminal so Node picks up `NODE_EXTRA_CA_CERTS` / `NODE_USE_SYSTEM_CA`, or allow-list the AI provider's domain in the antivirus. Never disable TLS checks. Run `npm run ai:check` to test. |
| "AI not configured" badge | Set `AI_PROVIDER` and its key in `.env.local`, then restart. Or use Manual AI import. |
| `Rate limit exceeded` at login | Wait 5 minutes (10 attempts per 5 minutes per IP and per email). |
| PGlite errors after running scripts while the server was up | Stop the server; only one process may open `data/pglite`. Restore from a backup if needed (see DEPLOYMENT.md). |
| Website extraction refused | Private/local addresses, non-standard ports, robots.txt-disallowed pages, logins and anti-bot protection are never bypassed. Paste the content instead. |
| Job stuck in *processing* | Jobs whose lock is older than 5 minutes are picked up again automatically. You can also use **Retry failed / resume**. |
| "Cannot approve: weights total X%" | Edit the weights, or click **Normalise to 100%** (it only runs when you click it). |
| Context-specific topics are dropped | Approve the context layer (Context Mapping), or keep generating generic topics. |

More documentation: [ARCHITECTURE.md](ARCHITECTURE.md) · [METHODOLOGY.md](METHODOLOGY.md) · [DEPLOYMENT.md](DEPLOYMENT.md) · [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md)
