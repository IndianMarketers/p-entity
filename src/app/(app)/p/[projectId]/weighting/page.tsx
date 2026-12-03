import { projectPage, plain } from "@/server/page";
import { weightingMatrix, frameworkState } from "@/server/services/weighting";
import { WeightingView } from "./weighting-view";

export const metadata = { title: "Entity Weighting" };

export default async function WeightingPage({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<{ version?: string }> }) {
  const { projectId } = await params;
  const { version } = await searchParams;
  const { ctx, client } = await projectPage(projectId);
  const state = await frameworkState(ctx, client.id);
  const valid = version && state.versions.some((v) => v.id === version && v.status !== "draft") ? version : undefined;
  const matrix = await weightingMatrix(ctx, client.id, valid);
  return (
    <WeightingView
      projectId={projectId}
      client={plain({ id: client.id, name: client.name, entitySetStatus: client.entitySetStatus })}
      matrix={plain(matrix)}
      versions={plain(state.versions.filter((v) => v.status !== "draft").map((v) => ({ id: v.id, version: v.version, status: v.status })))}
    />
  );
}
