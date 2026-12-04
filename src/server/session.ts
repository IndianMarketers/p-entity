import { cookies } from "next/headers";
import { and, eq, gt, inArray, lt } from "drizzle-orm";
import { getDb } from "@/db";
import { sessions, users, workspaces, workspaceMembers } from "@/db/schema";
import { hashSessionToken, verifyPassword } from "@/lib/auth/password";
import { randomToken } from "@/lib/hash";
import { membershipFor, type Ctx, type Role } from "./access";
import { AppError, unauthorized } from "./errors";

export const SESSION_COOKIE = "pe_session";

export async function createSession(userId: string) {
  const db = await getDb();
  const token = randomToken(32);
  const ttlH = Number(process.env.SESSION_TTL_HOURS ?? 12);
  const expiresAt = new Date(Date.now() + ttlH * 3600 * 1000);
  await db.insert(sessions).values({ tokenHash: hashSessionToken(token), userId, expiresAt });
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    const db = await getDb();
    await db.delete(sessions).where(eq(sessions.tokenHash, hashSessionToken(token)));
  }
  jar.delete(SESSION_COOKIE);
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  workspaceId: string;
  workspaceName: string;
  role: Role;
}

/**
 * Sign-in is OFF by default (locally and on Vercel): there is no login screen and everyone using the
 * app acts as the workspace owner. Set REQUIRE_LOGIN=true to turn sign-in back on; AUTH_MODE
 * (local | supabase) then chooses how people sign in. AUTH_MODE=none also keeps it off.
 */
export function authDisabled() {
  if (process.env.AUTH_MODE === "none") return true;
  return process.env.REQUIRE_LOGIN !== "true";
}

/** The workspace owner (or first admin) - the user everyone acts as when sign-in is switched off. */
async function defaultUser(): Promise<SessionUser | null> {
  const db = await getDb();
  const find = async () => {
    const rows = await db
      .select({ id: users.id, email: users.email, name: users.name, active: users.isActive, workspaceId: workspaceMembers.workspaceId, role: workspaceMembers.role })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(inArray(workspaceMembers.role, ["owner", "admin"]));
    return rows.filter((r) => r.active).sort((a, b) => (a.role === "owner" ? 0 : 1) - (b.role === "owner" ? 0 : 1))[0];
  };
  let u = await find();
  if (!u) {
    // Empty database (e.g. a brand-new deployment): create the workspace and its owner so the app opens.
    let [ws] = await db.select().from(workspaces).limit(1);
    if (!ws) [ws] = await db.insert(workspaces).values({ name: process.env.SEED_WORKSPACE_NAME || "Indian Marketers" }).returning();
    const email = (process.env.SEED_ADMIN_EMAIL || "owner@workspace.local").trim().toLowerCase();
    let [owner] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!owner) [owner] = await db.insert(users).values({ email, name: "Admin", passwordHash: null }).onConflictDoNothing().returning();
    if (owner) await db.insert(workspaceMembers).values({ workspaceId: ws.id, userId: owner.id, role: "owner" }).onConflictDoNothing();
    u = await find();
  }
  if (!u) return null;
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, u.workspaceId)).limit(1);
  return { id: u.id, email: u.email, name: u.name, workspaceId: u.workspaceId, workspaceName: ws?.name ?? "", role: u.role as Role };
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const fromCookie = await sessionFromCookie();
  if (fromCookie) return fromCookie;
  return authDisabled() ? defaultUser() : null;
}

async function sessionFromCookie(): Promise<SessionUser | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const db = await getDb();
  const [row] = await db
    .select({ id: users.id, email: users.email, name: users.name, active: users.isActive })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashSessionToken(token)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!row || !row.active) return null;
  const m = await membershipFor(db, row.id);
  if (!m) return null;
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, m.workspaceId)).limit(1);
  return { id: row.id, email: row.email, name: row.name, workspaceId: m.workspaceId, workspaceName: ws?.name ?? "", role: m.role as Role };
}

export async function requireCtx(): Promise<Ctx & { user: SessionUser }> {
  const user = await getSessionUser();
  if (!user) throw unauthorized();
  const db = await getDb();
  return { db, userId: user.id, workspaceId: user.workspaceId, role: user.role, user };
}

/** Verify credentials according to AUTH_MODE. Returns the local user id. */
export async function authenticate(email: string, password: string): Promise<string> {
  const db = await getDb();
  const normalized = email.trim().toLowerCase();
  const [u] = await db.select().from(users).where(eq(users.email, normalized)).limit(1);
  const mode = process.env.AUTH_MODE ?? "local";
  if (mode === "supabase") {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) throw new AppError("Supabase Auth is selected but NEXT_PUBLIC_SUPABASE_URL / ANON_KEY are not configured.", 500, "config");
    const res = await fetch(`${url.replace(/\/$/, "")}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: key, "content-type": "application/json" },
      body: JSON.stringify({ email: normalized, password }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new AppError("Invalid email or password.", 401, "invalid_credentials");
    if (!u || !u.isActive) throw new AppError("This account is not a member of any workspace. Ask an admin to add you.", 403, "no_membership");
    return u.id;
  }
  const ok = await verifyPassword(password, u?.passwordHash);
  if (!u || !ok || !u.isActive) throw new AppError("Invalid email or password.", 401, "invalid_credentials");
  return u.id;
}
