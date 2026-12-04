import { eq } from "drizzle-orm";
import { pageCtx, plain } from "@/server/page";
import { aiStatus, usageSummary } from "@/server/services/settings";
import { listJobs } from "@/server/jobs";
import { listClients } from "@/server/services/clients";
import { providerStatus, type ProviderName } from "@/lib/ai/providers";
import { dbKind } from "@/db";
import { authDisabled } from "@/server/session";
import * as s from "@/db/schema";
import { SettingsView } from "./settings-view";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const ctx = await pageCtx();
  const [ai, usage, jobs, members, clients, access] = await Promise.all([
    aiStatus(ctx.db, ctx.workspaceId),
    usageSummary(ctx),
    listJobs(ctx, { limit: 30 }),
    ctx.db
      .select({ userId: s.users.id, email: s.users.email, name: s.users.name, role: s.workspaceMembers.role })
      .from(s.workspaceMembers)
      .innerJoin(s.users, eq(s.users.id, s.workspaceMembers.userId))
      .where(eq(s.workspaceMembers.workspaceId, ctx.workspaceId)),
    listClients(ctx),
    ctx.db.select().from(s.clientAccess),
  ]);
  const providers = (["groq", "gemini", "openai", "anthropic", "ollama"] as ProviderName[]).map((p) => {
    const st = providerStatus({ provider: p });
    return { provider: p, configured: st.configured, missing: st.missing, defaultModel: st.model, embeddings: st.supportsEmbeddings };
  });
  return (
    <SettingsView
      isAdmin={ctx.role === "owner" || ctx.role === "admin"}
      currentUserId={ctx.userId}
      ai={plain(ai)}
      providers={providers}
      envProvider={process.env.AI_PROVIDER || "none"}
      usage={plain(usage)}
      jobs={plain(jobs)}
      members={plain(members)}
      clients={plain(clients.map((c) => ({ id: c.id, name: c.name })))}
      access={plain(access)}
      system={{ database: dbKind(), authMode: authDisabled() ? "none (no sign-in)" : process.env.AUTH_MODE ?? "local", jobRunner: process.env.JOB_RUNNER ?? "inprocess", research: process.env.RESEARCH_PROVIDER ?? "none" }}
    />
  );
}
