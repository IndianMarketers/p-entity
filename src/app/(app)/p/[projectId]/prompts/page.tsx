import { projectPage, plain } from "@/server/page";
import { listPrompts, promptSummary, listCandidates, listAttributeCandidates } from "@/server/services/prompts";
import { approvedEntities } from "@/server/services/common";
import { PromptsView } from "./prompts-view";

export const metadata = { title: "Prompt Mapping" };

export default async function PromptsPage({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { projectId } = await params;
  const { tab } = await searchParams;
  const { ctx, client, project } = await projectPage(projectId);
  const [prompts, summary, candidates, attrs, ents] = await Promise.all([
    listPrompts(ctx, projectId),
    promptSummary(ctx, projectId),
    listCandidates(ctx, client.id),
    listAttributeCandidates(ctx, client.id),
    approvedEntities(ctx.db, client.id),
  ]);
  return (
    <PromptsView
      initialTab={tab ?? "prompts"}
      project={plain({ id: project.id, name: project.name, skipped: !!project.stageFlags?.prompt_mapping?.skipped })}
      client={plain({ id: client.id, name: client.name })}
      prompts={plain(prompts)}
      summary={summary}
      candidates={plain(candidates)}
      attributeCandidates={plain(attrs)}
      entities={plain(ents.map((e) => ({ id: e.id, code: e.code, name: e.name, familyName: e.familyName })))}
    />
  );
}
