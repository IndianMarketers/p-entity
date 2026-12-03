import Link from "next/link";
import { pageCtx, plain } from "@/server/page";
import { agencyDashboard } from "@/server/services/dashboard";
import { Badge, Card, EmptyState, PageHeader, Stat } from "@/components/ui";

export const metadata = { title: "Home" };

export default async function DashboardPage() {
  const ctx = await pageCtx();
  const d = plain(await agencyDashboard(ctx));
  return (
    <>
      <PageHeader title="Home" description="Overview of all clients and projects." />
      <div className="mb-5 rounded-lg border border-brand-100 bg-brand-50/60 p-4 dark:border-slate-700 dark:bg-slate-900">
        <div className="text-sm font-semibold">How it works</div>
        <ol className="mt-2 grid gap-2 text-[13px] md:grid-cols-3">
          <li>
            <b>1. Create a client</b> on the <Link className="text-brand-700 underline dark:text-brand-100" href="/clients">Clients</Link> page.
          </li>
          <li>
            <b>2. Add a project</b> (a city, outlet or product) and pick it in the box at the top.
          </li>
          <li>
            <b>3. Follow the numbered steps</b> in the left menu. Each page tells you what to do next and ends with an Excel export.
          </li>
        </ol>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Clients" value={d.totals.clients} />
        <Stat label="Projects" value={d.totals.projects} />
        <Stat label="Industry libraries" value={d.totals.libraries} />
        <Stat label="Projects in progress" value={d.totals.inProgress} />
        <Stat label="Topic projects with approved candidates" value={d.totals.completedTopicProjects} />
        <Stat label="Pending approvals" value={d.totals.pendingApprovals} tone={d.totals.pendingApprovals ? "warn" : undefined} />
      </div>
      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <Card title="Projects" className="lg:col-span-2" bodyClassName="p-0">
          {d.projects.length === 0 ? (
            <div className="p-4">
              <EmptyState title="No projects yet" description="Create a client, then add projects (cities, outlets, product categories ...)." action={<Link className="text-sm text-brand-600 underline" href="/clients">Go to clients</Link>} />
            </div>
          ) : (
            <table className="w-full text-left text-[13px]">
              <thead className="bg-slate-50 text-[11px] text-slate-500 uppercase dark:bg-slate-800">
                <tr>
                  <th className="px-4 py-2">Client</th>
                  <th className="px-4 py-2">Project</th>
                  <th className="px-4 py-2">Type</th>
                  <th className="px-4 py-2 text-right">Topic candidates</th>
                  <th className="px-4 py-2 text-right">Approved for validation</th>
                </tr>
              </thead>
              <tbody>
                {d.projects.map((p) => (
                  <tr key={p.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="px-4 py-2">{p.clientName}</td>
                    <td className="px-4 py-2">
                      <Link className="font-medium text-brand-700 hover:underline dark:text-brand-100" href={`/p/${p.id}`}>
                        {p.name}
                      </Link>
                    </td>
                    <td className="px-4 py-2 text-slate-500">{p.projectType.replace(/_/g, " ")}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{p.topics}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{p.approvedTopics}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <div className="space-y-5">
          <Card title="Pending approvals">
            <ul className="space-y-1.5 text-[13px]">
              <li className="flex justify-between">
                <span>Business profiles awaiting approval</span>
                <b>{d.pending.profiles}</b>
              </li>
              <li className="flex justify-between">
                <span>Entities pending review</span>
                <b>{d.pending.entities}</b>
              </li>
              <li className="flex justify-between">
                <span>New entity candidates</span>
                <b>{d.pending.candidates}</b>
              </li>
              <li className="flex justify-between">
                <span>Relationships pending review</span>
                <b>{d.pending.relationships}</b>
              </li>
              <li className="flex justify-between">
                <span>Consolidation groups to resolve</span>
                <b>{d.pending.clusters}</b>
              </li>
            </ul>
          </Card>
          <Card title="Recent AI jobs" bodyClassName="p-0">
            {d.recentJobs.length === 0 ? (
              <p className="p-4 text-xs text-slate-500">No jobs yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                {d.recentJobs.map((j) => (
                  <li key={j.id} className="flex items-center gap-2 px-4 py-2">
                    <Badge status={j.status} />
                    <span className="truncate">{j.operation.replace(/_/g, " ")}</span>
                    <span className="ml-auto text-slate-400 tabular-nums">
                      {j.processedRecords}/{j.totalRecords}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
