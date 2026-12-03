import { projectPage, plain } from "@/server/page";
import { contextState } from "@/server/services/context";
import { ContextView } from "./context-view";

export const metadata = { title: "Location / context" };

export default async function ContextPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx } = await projectPage(projectId);
  const st = await contextState(ctx, projectId);
  return (
    <ContextView
      project={plain(st.project)}
      client={plain({ id: st.client.id, name: st.client.name })}
      instances={plain(st.instances)}
      sources={plain(st.sources.map((x) => ({ ...x, extractedText: x.extractedText.slice(0, 600), chars: x.extractedText.length })))}
      applicability={plain(st.applicability)}
    />
  );
}
