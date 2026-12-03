-- Optional hardening for Supabase deployments.
-- The application connects as the database owner (DATABASE_URL) and enforces workspace / client
-- isolation in application code. Enabling RLS with NO policies for anon/authenticated ensures that
-- Supabase's public PostgREST API (anon / authenticated keys) cannot read or write any table.
-- Run once after `npm run db:migrate`, and again after future migrations that add tables.

do $$
declare r record;
begin
  for r in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', r.tablename);
    execute format('revoke all on public.%I from anon, authenticated', r.tablename);
  end loop;
end $$;
