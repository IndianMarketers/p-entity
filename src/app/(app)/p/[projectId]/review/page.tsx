import { projectPage, plain } from "@/server/page";
import { topicPageData } from "@/server/services/topic-page";
import { listClusters } from "@/server/services/topics";
import { TopicReview } from "./topic-review";

export const metadata = { title: "Review & approve" };

export default async function ReviewPage({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { projectId } = await params;
  const { tab } = await searchParams;
  const { ctx, client, project } = await projectPage(projectId);
  const [data, clusters] = await Promise.all([topicPageData(ctx, projectId, client), listClusters(ctx, projectId)]);
  return <TopicReview initialTab={tab ?? "final"} project={plain(project)} client={plain({ id: client.id, name: client.name })} clusters={plain(clusters)} {...plain(data)} />;
}
