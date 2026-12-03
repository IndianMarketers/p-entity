import { eq } from "drizzle-orm";
import { projectPage, plain } from "@/server/page";
import { projectStages, projectMetrics } from "@/server/services/dashboard";
import * as s from "@/db/schema";
import { ProjectOverview } from "./project-overview";

export default async function ProjectHome({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx, project, client } = await projectPage(projectId);
  const [stages, m, pages] = await Promise.all([projectStages(ctx, projectId), projectMetrics(ctx, projectId), ctx.db.select().from(s.targetPages).where(eq(s.targetPages.projectId, projectId))]);
  return <ProjectOverview project={plain(project)} client={plain({ id: client.id, name: client.name })} stages={plain(stages)} counts={m.counts} pages={plain(pages)} />;
}
