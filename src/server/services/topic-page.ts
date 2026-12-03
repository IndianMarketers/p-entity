import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import type { Ctx } from "../access";
import { listTopics } from "./topics";
import { approvedEntities } from "./common";

/** Data shared by the Topic Generator and Topic Review pages. */
export async function topicPageData(ctx: Ctx, projectId: string, client: { id: string; industryId: string | null }) {
  const [topics, prompts, ents, insts, rels, industry] = await Promise.all([
    listTopics(ctx, projectId, { includeInactive: true }),
    ctx.db.select({ id: s.prompts.id, code: s.prompts.code, text: s.prompts.promptText }).from(s.prompts).where(eq(s.prompts.projectId, projectId)).orderBy(s.prompts.code),
    approvedEntities(ctx.db, client.id),
    ctx.db.select().from(s.contextInstances).where(eq(s.contextInstances.projectId, projectId)),
    ctx.db.select().from(s.entityRelationships).where(eq(s.entityRelationships.projectId, projectId)),
    client.industryId ? ctx.db.select().from(s.industries).where(eq(s.industries.id, client.industryId)) : Promise.resolve([]),
  ]);
  return {
    topics,
    prompts,
    entities: ents.map((e) => ({ id: e.id, code: e.code, name: e.name, familyName: e.familyName })),
    contexts: insts.filter((i) => i.reviewStatus === "approved").map((i) => ({ id: i.id, code: i.code, name: i.name })),
    relationships: rels.map((r) => ({ id: r.id, code: r.code, reviewStatus: r.reviewStatus, primaryEntityId: r.primaryEntityId })),
    stages: industry[0]?.journeyStages?.length ? industry[0].journeyStages : ["Awareness", "Research", "Evaluation", "Due Diligence", "Purchase", "Post-Purchase"],
    genres: industry[0]?.contentGenres ?? [],
  };
}
