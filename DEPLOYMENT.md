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

## 3. Vercel-compatible deployment (web app)

- Import the repository into Vercel (framework preset: Next.js). The build command is `npm run build`.
- Set these environment variables: `DATABASE_URL`, `AUTH_SECRET` (32+ random characters), `AUTH_MODE`, `JOB_RUNNER=external`, plus the selected AI provider key. Optionally set the `NEXT_PUBLIC_SUPABASE_*` values for Supabase Auth.
- **Do not** use PGlite on Vercel. Serverless filesystems are ephemeral, so `DATABASE_URL` is required there.
- Route handlers only enqueue AI jobs. They never run long AI work inside an HTTP request.

## 4. Worker deployment

AI jobs need a long-running process:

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

- Serverless free tiers have short function timeouts. That is why AI work runs in the worker.
- Free PostgreSQL tiers have storage, connection and inactivity-pause limits. A 2,000-prompt project with topics stays well within a few MB.
- Free AI tiers (for example Gemini) have rate limits. Lower the concurrency in Settings; the runner retries 429 responses with backoff.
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
