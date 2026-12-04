import { projectPage, plain } from "@/server/page";
import { projectMetrics } from "@/server/services/dashboard";
import { CoverageView } from "./coverage-view";

export const metadata = { title: "Coverage Dashboard" };

export default async function CoveragePage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx, client, project } = await projectPage(projectId);
  const m = await projectMetrics(ctx, projectId);
  return <CoverageView project={plain({ id: project.id, name: project.name })} client={plain({ name: client.name })} counts={m.counts} coverage={m.coverage} charts={m.charts} />;
}
