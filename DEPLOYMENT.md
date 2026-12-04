# Deployment

The application is **free-first**. It runs entirely on localhost, with no paid service required. Nothing in this repository purchases services or activates paid plans.

## 1. Local deployment (single machine)

```bash
npm install
```

```bash
cp .env.example .env.local
```

Set `AUTH_SECRET` and `SEED_ADMIN_*` in `.env.local`, then:

```bash
npm run db:migrate
```

```bash
npm run db:seed
```

```bash
npm run build
```

```bash
npm run start
```

- Data is stored in `./data/pglite` (embedded PostgreSQL). Back this folder up.
- AI jobs run inside the server process (`JOB_RUNNER=inprocess`).
- To share the app with colleagues on the same network, run it on an always-on machine and put it behind HTTPS (for example a reverse proxy). Keep `NODE_ENV=production` so that `Secure` cookies and the `AUTH_SECRET` check are enforced.

## 2. Production database

Use any PostgreSQL 14+ database. A Supabase free-tier project works:

1. Create the database and copy its connection string (use the pooled connection for serverless hosts).
2. Set `DATABASE_URL=postgresql://...` in the host's secret manager.
3. Run the migrations from a trusted machine:
   ```bash
   DATABASE_URL=... npm run db:migrate
   ```
   ```bash
   DATABASE_URL=... SEED_ADMIN_EMAIL=... SEED_ADMIN_PASSWORD=... npm run db:seed
   ```
4. Optional defence in depth on Supabase: apply `sql/supabase-rls.sql`. It enables RLS on every table with no policies for `anon` / `authenticated`, so the public Supabase API cannot read any data. The application connects with the database owner role, and authorisation is enforced in application code (see ARCHITECTURE.md → Security model).

## 3. Vercel deployment (web app, no separate worker needed)

1. **Create a PostgreSQL database.** Any free Postgres works: Neon (Vercel Marketplace → Neon), Supabase, or Vercel Postgres. Copy the **pooled** connection string (it usually contains `-pooler` or port `6543`) and make sure it ends with `?sslmode=require`.
2. **Import the GitHub repository into Vercel** (Add New → Project). Framework preset: Next.js. Leave the build command empty. Vercel runs `npm run vercel-build` by itself, which:
   - applies the database migrations to `DATABASE_URL`;
   - creates the workspace, the first admin user and the industry presets if they are missing (safe on every deploy);
   - runs `next build`.
3. **Set the Environment Variables** (Project → Settings → Environment Variables) before the first deploy:

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | the pooled PostgreSQL connection string |
   | `SEED_ADMIN_EMAIL` | optional: the email of the workspace owner everyone acts as |
   | `REQUIRE_LOGIN` | leave empty: **there is no login screen** and anyone with the link has full access. Set `true` to require sign-in (then also set `AUTH_MODE=local`, `AUTH_SECRET` with 32+ random characters, and `SEED_ADMIN_PASSWORD` with 10+ characters). |
   | `AI_PROVIDER` + its key | e.g. `AI_PROVIDER=groq` and `GROQ_API_KEY=...` |
   | `MAX_UPLOAD_MB` / `NEXT_PUBLIC_MAX_UPLOAD_MB` | optional; defaults to 4 on Vercel, because Vercel rejects request bodies over 4.5 MB |

4. Deploy. Open `/api/health` to check the database connection, then open the site (no sign-in unless `REQUIRE_LOGIN=true`).

**How AI jobs run on Vercel.** No worker process is needed. On Vercel the job runner switches itself to `serverless` mode:
- after a job is created, retried or checked, the API route keeps working on queued batches after sending its response (`after()`, up to the route's `maxDuration` of 300 s);
- each run stops starting new batches after `JOB_TIME_BUDGET_S` seconds (default 200) and puts the job back in the queue;
- while the AI panel is open it checks the job every few seconds, and each check continues the job from where it stopped. Finished batches are never re-applied;
- if a run is cut off in the middle of a batch, that batch is retried after the 5-minute stale-lock window.

So long jobs carry on while someone has the page open. To finish jobs with nobody watching, run the worker below as well, with `JOB_RUNNER=external`.

**Do not** use PGlite on Vercel. Its disk is wiped between requests, so the app stops with a clear error if `DATABASE_URL` is missing there.

## 4. Worker deployment (optional)

Not needed on Vercel (see above). For a long-running process that finishes AI jobs without anyone watching:

```bash
npm ci
```

```bash
DATABASE_URL=... JOB_RUNNER=external AI_PROVIDER=... <PROVIDER>_API_KEY=... npm run worker
```

Host it on any always-on Node host, for example a small VM, a container service, or a free-tier background worker where available. Several workers can run at once: jobs are claimed with a lock, and stale locks (older than 5 minutes) are reclaimed, so a crashed worker's job resumes automatically without re-applying finished batches.

## 5. Environment secrets

| Variable | Where | Notes |
| --- | --- | --- |
| `AUTH_SECRET` | web | Required in production, at least 32 random characters. |
| `DATABASE_URL` | web + worker + migration machine | Never exposed to the browser. |
| `OPENAI_API_KEY` / `GEMINI_API_KEY` / `ANTHROPIC_API_KEY` | web + worker | Only the selected provider's key is needed. |
| `OLLAMA_BASE_URL` | web + worker | Local or self-hosted model server. |
| `SUPABASE_SERVICE_ROLE_KEY` | not required | Reserved. Never put it in `NEXT_PUBLIC_*`. |

`.env`, `.env.local` and `data/` are git-ignored. Rotate any key that was ever committed.

## 6. Authentication setup in production

Sign-in is off unless `REQUIRE_LOGIN=true` is set. With it on:

- **Local mode:** create users with **Settings → Team & access** or `npm run user:create`. Share initial passwords out of band.
- **Supabase mode:** create users in Supabase Auth, then add the same email as a workspace member in the app (no password).
- Use HTTPS so that cookies are sent with `Secure`.

## 7. Security checks before go-live

- [ ] `NODE_ENV=production` and a real `AUTH_SECRET` (the app refuses to start sessions with the placeholder).
- [ ] HTTPS enforced at the proxy or host.
- [ ] `npm test` passes, and `npm run e2e` passes against a staging instance with demo data.
- [ ] Only the selected AI provider key is configured; check usage limits in Settings.
- [ ] Database not publicly reachable, or RLS applied (Supabase).
- [ ] Back-up schedule configured (see below).
- [ ] Admin accounts reviewed; least privilege (viewer / restricted) for contractors.

## 8. Limitations of free hosting

- Serverless free tiers have short function timeouts. That is why AI work on Vercel runs in time-boxed chunks (see section 3), or in the optional worker.
- Free PostgreSQL tiers have storage, connection and inactivity-pause limits. A 2,000-prompt project with topics stays well within a few MB.
- Free AI tiers (for example Groq or Gemini) have rate limits. The runner waits as long as the provider asks before retrying a 429; lower the concurrency in Settings if it happens often.
- Search grounding (`RESEARCH_PROVIDER=gemini_grounding`) depends on what your Gemini plan supports.

## 9. Backup and recovery

- **PGlite (local):** stop the server, then copy `data/pglite` (for example to `data/backup-YYYYMMDD`). To restore, stop the server and replace the folder.
- **PostgreSQL / Supabase:** back up with `pg_dump`:
  ```bash
  pg_dump "$DATABASE_URL" -Fc -f pentity-$(date +%F).dump
  ```
  Restore with `pg_restore`:
  ```bash
  pg_restore -d "$DATABASE_URL" --clean pentity-YYYY-MM-DD.dump
  ```
  Supabase also provides managed backups on paid plans.
- The exported XLSX workbooks are a human-readable snapshot of each project, but they are not a full backup: history and audit logs live only in the database.
