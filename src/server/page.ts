import { redirect, notFound } from "next/navigation";
import { cookies } from "next/headers";
import { requireCtx } from "./session";
import { loadProject, type Ctx } from "./access";
import { AppError } from "./errors";
import { ensureRunner } from "./jobs";
import type { SessionUser } from "./session";

/** For server components: returns the authenticated context or redirects to /login. */
export async function pageCtx(): Promise<Ctx & { user: SessionUser }> {
  try {
    const ctx = await requireCtx();
    ensureRunner();
    return ctx;
  } catch (e) {
    if (e instanceof AppError && e.status === 401) redirect("/login");
    throw e;
  }
}

export async function projectPage(projectId: string) {
  const ctx = await pageCtx();
  try {
    const { project, client } = await loadProject(ctx, projectId);
    return { ctx, project, client };
  } catch (e) {
    if (e instanceof AppError && (e.status === 404 || e.status === 403)) notFound();
    throw e;
  }
}

export async function activeProjectId(): Promise<string | null> {
  const jar = await cookies();
  return jar.get("pe_project")?.value ?? null;
}

export type Plain<T> = T extends Date ? string : T extends Array<infer U> ? Plain<U>[] : T extends object ? { [K in keyof T]: Plain<T[K]> } : T;

/** Serialise rows for client components (Dates -> ISO strings). */
export function plain<T>(v: T): Plain<T> {
  return JSON.parse(JSON.stringify(v));
}
