import { projectPage, plain } from "@/server/page";
import { frameworkState } from "@/server/services/weighting";
import { approvedProfile } from "@/server/services/clients";
import { FRAMEWORK_TEMPLATES } from "@/data/framework-templates";
import { VariablesView } from "./variables-view";

export const metadata = { title: "Decision Variables" };

export default async function VariablesPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const { ctx, client } = await projectPage(projectId);
  const [state, profile] = await Promise.all([frameworkState(ctx, client.id), approvedProfile(ctx, client.id)]);
  return (
    <VariablesView
      client={plain({ id: client.id, name: client.name })}
      state={plain(state)}
      profileApproved={!!profile}
      templates={FRAMEWORK_TEMPLATES.map((t) => ({ key: t.key, name: t.name, status: t.status, note: t.note, industry: t.industry }))}
    />
  );
}
