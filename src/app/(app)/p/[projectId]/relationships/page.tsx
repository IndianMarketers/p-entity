import { eq, and } from "drizzle-orm";
import { projectPage, plain } from "@/server/page";
import { listRelationships } from "@/server/services/relationships";
import { approvedEntities } from "@/server/services/common";
import * as s from "@/db/schema";
import { RelationshipsView } from "./relationships-view";

export const metadata = { title: "Entity Relationships" };

export default async function RelationshipsPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx, client, project } = await projectPage(projectId);
  const [rels, ents, insts, prompts] = await Promise.all([
    listRelationships(ctx, projectId),
    approvedEntities(ctx.db, client.id),
    ctx.db.select().from(s.contextInstances).where(and(eq(s.contextInstances.projectId, projectId), eq(s.contextInstances.reviewStatus, "approved"))),
    ctx.db.select({ id: s.prompts.id, code: s.prompts.code, text: s.prompts.promptText }).from(s.prompts).where(eq(s.prompts.projectId, projectId)).orderBy(s.prompts.code),
  ]);
  return (
    <RelationshipsView
      project={plain({ id: project.id, name: project.name, relationshipsApprovedAt: project.relationshipsApprovedAt })}
      client={plain({ id: client.id, name: client.name })}
      relationships={plain(rels)}
      entities={plain(ents.map((e) => ({ id: e.id, code: e.code, name: e.name, familyName: e.familyName })))}
      contexts={plain(insts.map((i) => ({ id: i.id, code: i.code, name: i.name })))}
      prompts={plain(prompts)}
    />
  );
}
