/**
 * Server-side authorisation. Every client/project-scoped operation goes through these checks,
 * which enforce workspace isolation and client-specific permissions.
 */
import { and, eq } from "drizzle-orm";
import type { DBOrTx } from "@/db";
import { clients, projects, workspaceMembers, clientAccess, auditLogs } from "@/db/schema";
import { forbidden, notFound } from "./errors";

export type Role = "owner" | "admin" | "editor" | "viewer" | "restricted";

export interface Ctx {
  db: DBOrTx;
  userId: string;
  workspaceId: string;
  role: Role;
}

export const canWriteRole = (r: Role | string) => r === "owner" || r === "admin" || r === "editor" || r === "restricted";
export const isAdminRole = (r: Role | string) => r === "owner" || r === "admin";

export async function membershipFor(db: DBOrTx, userId: string, workspaceId?: string) {
  const rows = await db.select().from(workspaceMembers).where(eq(workspaceMembers.userId, userId));
  if (rows.length === 0) return null;
  return (workspaceId ? rows.find((r) => r.workspaceId === workspaceId) : rows[0]) ?? null;
}

export function requireWrite(ctx: Ctx) {
  if (!canWriteRole(ctx.role)) throw forbidden("Your role is read-only.");
}

export function requireAdmin(ctx: Ctx) {
  if (!isAdminRole(ctx.role)) throw forbidden("Only workspace admins can do this.");
}

export async function loadClient(ctx: Ctx, clientId: string, write = false) {
  const [c] = await ctx.db.select().from(clients).where(eq(clients.id, clientId)).limit(1);
  // Same error for "missing" and "other workspace" to avoid leaking existence.
  if (!c || c.workspaceId !== ctx.workspaceId) throw notFound("Client");
  if (ctx.role === "restricted") {
    const [a] = await ctx.db
      .select()
      .from(clientAccess)
      .where(and(eq(clientAccess.clientId, clientId), eq(clientAccess.userId, ctx.userId)))
      .limit(1);
    if (!a) throw notFound("Client");
    if (write && a.role === "viewer") throw forbidden("Read-only access to this client.");
  } else if (write) requireWrite(ctx);
  return c;
}

export async function loadProject(ctx: Ctx, projectId: string, write = false) {
  const [p] = await ctx.db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!p) throw notFound("Project");
  const client = await loadClient(ctx, p.clientId, write);
  return { project: p, client };
}

export async function audit(
  ctx: Ctx,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown> = {},
  scope: { clientId?: string | null; projectId?: string | null } = {},
) {
  await ctx.db.insert(auditLogs).values({
    workspaceId: ctx.workspaceId,
    userId: ctx.userId,
    action,
    entityType,
    entityId,
    details,
    clientId: scope.clientId ?? null,
    projectId: scope.projectId ?? null,
  });
}
