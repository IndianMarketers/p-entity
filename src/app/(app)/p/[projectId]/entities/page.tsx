import { projectPage, plain } from "@/server/page";
import { listClientEntities, listSuggestions, reconcile } from "@/server/services/entities";
import { EntityMaster } from "./entity-master";

export const metadata = { title: "Entity Master" };

export default async function EntitiesPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx, client, project } = await projectPage(projectId);
  const [entities, suggestions, rec] = await Promise.all([listClientEntities(ctx, client.id), listSuggestions(ctx, client.id), reconcile(ctx, client.id)]);
  return <EntityMaster client={plain(client)} project={plain({ id: project.id, name: project.name })} entities={plain(entities)} suggestions={plain(suggestions)} reconcile={plain(rec)} />;
}
