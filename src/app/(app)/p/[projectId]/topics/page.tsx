import { projectPage, plain } from "@/server/page";
import { topicPageData } from "@/server/services/topic-page";
import { TopicGenerator } from "./topic-generator";

export const metadata = { title: "Topic Generator" };

export default async function TopicsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx, client, project } = await projectPage(projectId);
  const data = await topicPageData(ctx, projectId, client);
  return <TopicGenerator project={plain(project)} client={plain({ id: client.id, name: client.name })} {...plain(data)} />;
}
