import * as schema from "./schema";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import path from "node:path";
import fs from "node:fs";

/**
 * Database access.
 *  - DATABASE_URL set  -> node-postgres pool (PostgreSQL / Supabase)
 *  - DATABASE_URL empty -> embedded PGlite (real PostgreSQL compiled to WASM) persisted in PGLITE_DIR
 *
 * Both drivers expose the same Drizzle PgDatabase API; we type it as NodePgDatabase for convenience.
 */
export type DB = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type DBOrTx = DB | Tx;

type Holder = { db?: DB; init?: Promise<DB>; close?: () => Promise<void>; kind?: "pglite" | "postgres" };
const g = globalThis as unknown as { __pentityDb?: Holder };
const holder: Holder = (g.__pentityDb ??= {});

export function dbKind(): "pglite" | "postgres" {
  return process.env.DATABASE_URL ? "postgres" : "pglite";
}

async function create(): Promise<DB> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { Pool } = await import("pg");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    // Serverless functions each hold their own pool, so keep it small there (use the provider's pooled URL).
    const pool = new Pool({ connectionString: url, max: Number(process.env.DB_POOL_MAX ?? (process.env.VERCEL ? 3 : 10)), idleTimeoutMillis: process.env.VERCEL ? 10_000 : 30_000 });
    holder.close = () => pool.end();
    holder.kind = "postgres";
    return drizzle(pool, { schema });
  }
  if (process.env.VERCEL)
    throw new Error("DATABASE_URL is not set. On Vercel the embedded database cannot be used (the disk is wiped between requests): add a PostgreSQL connection string (Neon, Supabase, Vercel Postgres) as DATABASE_URL in the project's Environment Variables.");
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const dir = path.resolve(/*turbopackIgnore: true*/ process.cwd(), process.env.PGLITE_DIR || "./data/pglite");
  fs.mkdirSync(dir, { recursive: true });
  const client = new PGlite(dir);
  await client.waitReady;
  holder.close = () => client.close();
  holder.kind = "pglite";
  return drizzle(client, { schema }) as unknown as DB;
}

export async function getDb(): Promise<DB> {
  if (holder.db) return holder.db;
  if (!holder.init) {
    holder.init = create().then(
      (db) => {
        holder.db = db;
        return db;
      },
      (e) => {
        // don't cache a failed open: the next request retries (e.g. after the data folder is restored)
        holder.init = undefined;
        if (dbKind() === "pglite")
          console.error(`[db] Could not open the embedded database at ${process.env.PGLITE_DIR || "./data/pglite"}. It may be in use by another process (stop other scripts) or damaged (restore a backup, or move the folder away and run npm run db:migrate && npm run db:seed).`);
        throw e;
      },
    );
  }
  return holder.init;
}

/** For tests: inject an already-created database (e.g. in-memory PGlite). */
export function setDbForTesting(db: DB | undefined) {
  holder.db = db;
  holder.init = db ? Promise.resolve(db) : undefined;
}

export async function closeDb() {
  await holder.close?.();
  holder.db = undefined;
  holder.init = undefined;
}

export { schema };
