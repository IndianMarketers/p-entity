/**
 * Worked-example snapshot: every row of the example (library, client, project and all 10 steps) as JSON,
 * so the same reviewed example can be loaded into any database - the local PGlite or Neon on Vercel.
 *
 * Rows keep their ids. Only the things that differ per database are remapped on load:
 * workspace, users (-> the workspace owner) and industries (matched by name).
 */
import fs from "node:fs";
import { and, eq, getTableName, inArray, is, sql } from "drizzle-orm";
import { PgTable, getTableConfig, type PgColumn } from "drizzle-orm/pg-core";
import type { DB } from "../../src/db";
import * as s from "../../src/db/schema";

/** Per-database or bulky operational tables that are not part of the example itself. */
const SKIP = new Set([
  "users",
  "sessions",
  "workspaces",
  "workspace_members",
  "client_access",
  "industries",
  "application_settings",
  "ai_generation_jobs",
  "ai_job_batches",
  "ai_response_cache",
  "ai_usage_logs",
  "export_jobs",
  "audit_logs",
  "rate_limits",
]);

type Snapshot = { version: 1; createdAt: string; clientId: string; industries: Record<string, string>; tables: Record<string, Array<Record<string, unknown>>> };

function allTables(): PgTable[] {
  return (Object.values(s) as unknown[]).filter((x): x is PgTable => is(x, PgTable));
}

/** FK info per table: column key -> referenced table name. */
function fks(t: PgTable) {
  const cfg = getTableConfig(t);
  const out: Array<{ key: string; col: PgColumn; target: string }> = [];
  for (const fk of cfg.foreignKeys) {
    const r = fk.reference();
    if (r.columns.length !== 1) continue;
    const col = r.columns[0];
    const key = Object.entries(t).find(([, v]) => v === col)?.[0];
    if (key) out.push({ key, col, target: getTableName(r.foreignTable) });
  }
  return out;
}

/** Parents before children; edges that close a cycle are left out (those columns are filled in a second pass). */
function ordered(): PgTable[] {
  const tables = allTables().filter((t) => !SKIP.has(getTableName(t)));
  const byName = new Map(tables.map((t) => [getTableName(t), t]));
  const out: PgTable[] = [];
  const state = new Map<string, 1 | 2>();
  const visit = (t: PgTable) => {
    const n = getTableName(t);
    if (state.get(n)) return;
    state.set(n, 1);
    for (const f of fks(t)) {
      const dep = byName.get(f.target);
      if (dep && f.target !== n && !state.get(f.target)) visit(dep);
    }
    state.set(n, 2);
    out.push(t);
  };
  tables.forEach(visit);
  return out;
}

export async function exportSnapshot(db: DB, clientId: string, file: string) {
  const inds = await db.select().from(s.industries);
  const snap: Snapshot = { version: 1, createdAt: new Date().toISOString(), clientId, industries: Object.fromEntries(inds.map((i) => [i.id, i.name])), tables: {} };
  for (const t of ordered()) {
    const rows = (await db.select().from(t)) as Array<Record<string, unknown>>;
    if (rows.length) snap.tables[getTableName(t)] = rows;
  }
  fs.writeFileSync(file, JSON.stringify(snap));
  return Object.fromEntries(Object.entries(snap.tables).map(([k, v]) => [k, v.length]));
}

const MARKER = "example_snapshot";

/** Deletes the rows a snapshot put in, children first. */
async function removeSnapshotRows(tx: DB, snap: Snapshot) {
  for (const t of ordered().reverse()) {
    const rows = snap.tables[getTableName(t)];
    if (!rows?.length) continue;
    const cfg = getTableConfig(t);
    const keyOf = (c: PgColumn) => Object.entries(t).find(([, v]) => v === c)?.[0]!;
    const idCol = cfg.columns.find((c) => c.primary);
    if (idCol) {
      const ids = rows.map((r) => r[keyOf(idCol)] as string);
      for (let i = 0; i < ids.length; i += 500) await tx.delete(t).where(inArray(idCol, ids.slice(i, i + 500)));
    } else if (cfg.primaryKeys[0]) {
      const pk = cfg.primaryKeys[0].columns;
      for (const r of rows) await tx.delete(t).where(and(...pk.map((c) => eq(c, r[keyOf(c)] as string))));
    }
  }
}

/**
 * Loads the example. Does nothing when this exact snapshot is already loaded; an older copy of the
 * example is replaced (so edits made to the example inside the app are reset on the next load).
 */
export async function loadSnapshot(db: DB, file: string, target: { workspaceId: string; ownerId: string }) {
  const snap = JSON.parse(fs.readFileSync(file, "utf8")) as Snapshot;
  const markerWhere = and(eq(s.applicationSettings.workspaceId, target.workspaceId), eq(s.applicationSettings.key, MARKER));
  const [exists] = await db.select({ id: s.clients.id }).from(s.clients).where(eq(s.clients.id, snap.clientId)).limit(1);
  const [marker] = await db.select().from(s.applicationSettings).where(markerWhere).limit(1);
  if (exists && marker?.value === snap.createdAt) return false;
  const inds = await db.select().from(s.industries).where(eq(s.industries.workspaceId, target.workspaceId));
  const indMap = new Map(Object.entries(snap.industries).map(([id, name]) => [id, inds.find((i) => i.name === name)?.id ?? null]));

  await db.transaction(async (tx) => {
    if (exists) await removeSnapshotRows(tx as unknown as DB, snap);
    if (marker) await tx.update(s.applicationSettings).set({ value: snap.createdAt }).where(markerWhere);
    else await tx.insert(s.applicationSettings).values({ workspaceId: target.workspaceId, key: MARKER, value: snap.createdAt });
    const done = new Set<string>();
    const later: Array<{ t: PgTable; idKey: string; id: unknown; set: Record<string, unknown> }> = [];
    for (const t of ordered()) {
      const name = getTableName(t);
      const rows = snap.tables[name];
      done.add(name);
      if (!rows?.length) continue;
      const cols = getTableConfig(t).columns;
      const keyOf = (c: PgColumn) => Object.entries(t).find(([, v]) => v === c)?.[0]!;
      const dateKeys = cols.filter((c) => c.dataType === "date").map(keyOf);
      const links = fks(t);
      const idCol = cols.find((c) => c.primary);
      for (const raw of rows) {
        const row: Record<string, unknown> = { ...raw };
        for (const k of dateKeys) if (typeof row[k] === "string") row[k] = new Date(row[k] as string);
        const deferred: Record<string, unknown> = {};
        for (const f of links) {
          const v = row[f.key];
          if (v == null) continue;
          if (f.target === "workspaces") row[f.key] = target.workspaceId;
          else if (f.target === "users") row[f.key] = target.ownerId;
          else if (f.target === "industries") row[f.key] = indMap.get(String(v)) ?? null;
          else if (SKIP.has(f.target)) row[f.key] = null;
          else if (f.target === name || !done.has(f.target)) {
            deferred[f.key] = v;
            row[f.key] = null;
          }
        }
        // plain user-id columns without a foreign key (createdBy etc.)
        for (const k of ["createdBy", "updatedBy", "resolvedBy", "changedBy", "approvedBy", "reviewedBy"]) if (typeof row[k] === "string" && row[k]) row[k] = target.ownerId;
        await tx.insert(t).values(row as never);
        if (Object.keys(deferred).length && idCol) later.push({ t, idKey: keyOf(idCol), id: row[keyOf(idCol)], set: deferred });
      }
    }
    for (const l of later) {
      const col = (l.t as unknown as Record<string, PgColumn>)[l.idKey];
      await tx.update(l.t).set(l.set as never).where(eq(col, l.id as string));
    }
  });
  // sequences are not used (codes are computed), but keep PG statistics fresh for the new rows
  await db.execute(sql`analyze`).catch(() => {});
  return true;
}
