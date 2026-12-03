import Link from "next/link";
import { pageCtx } from "@/server/page";
import { listClients } from "@/server/services/clients";
import { Card, EmptyState, Notice, PageHeader, Badge } from "@/components/ui";

export const metadata = { title: "Projects" };

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<{ select?: string }> }) {
  const { select } = await searchParams;
  const ctx = await pageCtx();
  const clients = await listClients(ctx);
  const section = select && /^[a-z]+$/.test(select) ? select : "";
  return (
    <>
      <PageHeader title="Projects" description="A project is a city, locality, outlet, product or service category, audience segment, landing page or any custom business context. Project modules only operate inside the selected client/project." />
      {section && <Notice tone="info">Select a project to open the {section.replace(/^\w/, (c) => c.toUpperCase())} module.</Notice>}
      <div className="mt-4 space-y-4">
        {clients.length === 0 && <EmptyState title="No clients yet" action={<Link className="text-sm text-brand-600 underline" href="/clients">Create a client</Link>} />}
        {clients.map((c) => (
          <Card key={c.id} title={<Link href={`/clients/${c.id}`} className="hover:underline">{c.name}</Link>} description={c.industryName}>
            {c.projects.length === 0 ? (
              <p className="text-xs text-slate-500">
                No projects. <Link className="text-brand-600 underline" href={`/clients/${c.id}`}>Add one on the client page.</Link>
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {c.projects.map((p) => (
                  <Link key={p.id} href={section ? `/p/${p.id}/${section}` : `/p/${p.id}`} className="rounded-md border border-slate-200 p-3 hover:border-brand-200 hover:bg-brand-50/40 dark:border-slate-700 dark:hover:bg-slate-800">
                    <div className="font-medium">{p.name}</div>
                    <div className="mt-0.5 flex items-center gap-1 text-xs text-slate-500">
                      <Badge>{p.isGeographic ? "Geographical" : "Non-geographical"}</Badge> {p.projectType.replace(/_/g, " ")}
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </Card>
        ))}
      </div>
    </>
  );
}
