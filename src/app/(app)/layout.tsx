import { pageCtx, activeProjectId } from "@/server/page";
import { listClients } from "@/server/services/clients";
import { aiStatus } from "@/server/services/settings";
import { AppShell } from "@/components/app-shell";
import { loadProject } from "@/server/access";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await pageCtx();
  const clients = await listClients(ctx);
  let active: { projectId: string; projectName: string; clientId: string; clientName: string } | null = null;
  const pid = await activeProjectId();
  if (pid) {
    try {
      const { project, client } = await loadProject(ctx, pid);
      active = { projectId: project.id, projectName: project.name, clientId: client.id, clientName: client.name };
    } catch {
      active = null;
    }
  }
  const ai = await aiStatus(ctx.db, ctx.workspaceId);
  return (
    <AppShell
      user={{ name: ctx.user.name || ctx.user.email, email: ctx.user.email, role: ctx.user.role, workspace: ctx.user.workspaceName }}
      clients={clients.map((c) => ({ id: c.id, name: c.name, projects: c.projects.map((p) => ({ id: p.id, name: p.name })) }))}
      active={active}
      ai={{ configured: ai.status.configured, provider: ai.status.provider, model: ai.status.model, missing: ai.status.missing, embeddings: ai.status.supportsEmbeddings, grounding: ai.status.supportsGrounding }}
    >
      {children}
    </AppShell>
  );
}
