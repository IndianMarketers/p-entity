import Link from "next/link";
import { ArrowRight, Building2, FolderPlus, ListChecks, Sparkles, Library, CheckCircle2 } from "lucide-react";
import { pageCtx, plain, activeProjectId } from "@/server/page";
import { agencyDashboard, projectStages } from "@/server/services/dashboard";
import { Badge, Card, EmptyState, Stat } from "@/components/ui";
import { STEPS, combineStatus, nextStep, stepHref, type StepStatus } from "@/lib/steps";

export const metadata = { title: "Home" };

export default async function DashboardPage() {
  const ctx = await pageCtx();
  const d = plain(await agencyDashboard(ctx));
  const activeId = await activeProjectId();

  // per-project step progress (planning status only)
  const progress = await Promise.all(
    d.projects.map(async (p) => {
      try {
        const stages = await projectStages(ctx, p.id);
        const byKey = Object.fromEntries(stages.map((s) => [s.key, s.status as string]));
        const statuses = Object.fromEntries(STEPS.map((s) => [s.key, combineStatus(s.stages.map((k) => byKey[k] ?? "not_started"))])) as Record<string, StepStatus>;
        const done = STEPS.filter((s) => ["done", "skipped"].includes(statuses[s.key])).length;
        const next = nextStep(statuses);
        const needsReview = STEPS.filter((s) => statuses[s.key] === "attention").length;
        return { id: p.id, done, next, nextIdx: STEPS.indexOf(next), needsReview };
      } catch {
        return { id: p.id, done: 0, next: STEPS[0], nextIdx: 0, needsReview: 0 };
      }
    }),
  );
  const prog = new Map(progress.map((p) => [p.id, p]));
  const firstName = (ctx.user.name || ctx.user.email).split(/[\s@]/)[0];
  const current = d.projects.find((p) => p.id === activeId) ?? d.projects[0];
  const cp = current ? prog.get(current.id) : undefined;
  const hour = new Date().getHours();
  const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  return (
    <div className="space-y-6">
      {/* Hero */}
      <section className="pe-fade-in relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand-600 via-brand-700 to-indigo-900 p-6 text-white shadow-lg shadow-brand-900/20 md:p-8">
        <div aria-hidden className="pointer-events-none absolute -top-16 -right-16 h-64 w-64 rounded-full bg-white/10 blur-2xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-20 left-1/3 h-48 w-48 rounded-full bg-indigo-400/20 blur-2xl" />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-xl">
            <div className="text-sm text-brand-100">
              {greet}, {firstName}
            </div>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight md:text-3xl">Turn client knowledge into topic ideas you can trust.</h1>
            <p className="mt-2 text-sm text-brand-100/90">Pick a project, follow the 10 steps, and download a clean Excel file for your SEO team.</p>
          </div>
          {current && cp ? (
            <Link href={stepHref(cp.next, current.id, current.clientId)} className="group w-full max-w-sm rounded-xl bg-white/10 p-4 ring-1 ring-white/20 backdrop-blur transition hover:bg-white/15 sm:w-auto sm:min-w-[300px]">
              <div className="text-xs text-brand-100">Continue where you left off</div>
              <div className="mt-0.5 truncate font-semibold">
                {current.clientName} / {current.name}
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/20">
                <div className="h-full rounded-full bg-emerald-300" style={{ width: `${(cp.done / STEPS.length) * 100}%` }} />
              </div>
              <div className="mt-2 flex items-center justify-between text-sm">
                <span>
                  Step {cp.nextIdx + 1}: {cp.next.label}
                </span>
                <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
              </div>
            </Link>
          ) : (
            <Link href="/clients" className="inline-flex h-10 items-center gap-2 rounded-lg bg-white px-4 text-sm font-semibold text-brand-700 shadow hover:bg-brand-50">
              <Building2 className="h-4 w-4" /> Create your first client
            </Link>
          )}
        </div>
      </section>

      {/* Numbers */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Clients" value={d.totals.clients} />
        <Stat label="Projects" value={d.totals.projects} hint={`${d.totals.completedTopicProjects} with approved topics`} />
        <Stat label="Industry libraries" value={d.totals.libraries} />
        <Stat label="Waiting for your review" value={d.totals.pendingApprovals} tone={d.totals.pendingApprovals ? "warn" : "ok"} />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        {/* Projects */}
        <div className="xl:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold">Your projects</h2>
            <Link href="/clients" className="inline-flex items-center gap-1 text-[13px] font-medium text-brand-600 hover:underline dark:text-brand-300">
              <FolderPlus className="h-4 w-4" /> New project
            </Link>
          </div>
          {d.projects.length === 0 ? (
            <EmptyState title="No projects yet" description="Create a client, then add a project - a city, an outlet or a product category." action={<Link className="text-sm font-medium text-brand-600 underline" href="/clients">Go to clients</Link>} />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {d.projects.map((p) => {
                const g = prog.get(p.id)!;
                const pct = Math.round((g.done / STEPS.length) * 100);
                return (
                  <Link key={p.id} href={`/p/${p.id}`} className="group rounded-xl border border-slate-200/80 bg-white p-4 shadow-card transition hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-pop dark:border-slate-800 dark:bg-slate-900/70 dark:hover:border-brand-800">
                    <div className="flex items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-xs font-bold text-brand-700 dark:bg-brand-900/50 dark:text-brand-200">
                        {p.clientName
                          .replace(/\([^)]*\)/g, " ")
                          .split(/[^A-Za-z0-9]+/)
                          .filter(Boolean)
                          .slice(0, 2)
                          .map((x) => x[0])
                          .join("")
                          .toUpperCase() || "P"}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs text-slate-500">{p.clientName}</div>
                        <div className="truncate font-semibold text-slate-900 dark:text-white">{p.name}</div>
                      </div>
                      {g.needsReview > 0 && <Badge status="requires_review">{g.needsReview} to review</Badge>}
                    </div>
                    <div className="mt-4 flex items-center gap-2">
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div className="h-full rounded-full bg-gradient-to-r from-brand-500 to-emerald-500" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="text-xs font-medium text-slate-500 tabular-nums">{pct}%</span>
                    </div>
                    <div className="mt-3 flex items-center justify-between text-[13px]">
                      <span className="text-slate-600 dark:text-slate-300">
                        {g.done === STEPS.length ? (
                          <span className="inline-flex items-center gap-1 text-emerald-600">
                            <CheckCircle2 className="h-4 w-4" /> All steps done
                          </span>
                        ) : (
                          <>
                            Next: <b>{g.next.label}</b>
                          </>
                        )}
                      </span>
                      <span className="text-xs text-slate-400">
                        {p.topics} topics · {p.approvedTopics} approved
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {/* Right column */}
        <div className="space-y-6">
          <Card title="Waiting for your review" bodyClassName="p-2">
            {d.totals.pendingApprovals === 0 ? (
              <p className="px-3 py-4 text-center text-[13px] text-slate-500">Nothing waiting. Nice work!</p>
            ) : (
              <ul className="text-[13px]">
                {(
                  [
                    ["Business profiles to approve", d.pending.profiles],
                    ["Entities to approve", d.pending.entities],
                    ["New entity suggestions", d.pending.candidates],
                    ["Relationships to approve", d.pending.relationships],
                    ["Similar topic groups", d.pending.clusters],
                  ] as Array<[string, number]>
                )
                  .filter(([, n]) => n > 0)
                  .map(([label, n]) => (
                    <li key={label} className="flex items-center justify-between rounded-lg px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <span className="flex items-center gap-2">
                        <ListChecks className="h-4 w-4 text-amber-500" />
                        {label}
                      </span>
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">{n}</span>
                    </li>
                  ))}
              </ul>
            )}
          </Card>
          <Card title="Recent AI activity" bodyClassName="p-2">
            {d.recentJobs.length === 0 ? (
              <p className="px-3 py-4 text-center text-[13px] text-slate-500">No AI runs yet.</p>
            ) : (
              <ul className="text-[13px]">
                {d.recentJobs.slice(0, 6).map((j) => (
                  <li key={j.id} className="flex items-center gap-2 rounded-lg px-3 py-2">
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-brand-500" />
                    <span className="min-w-0 flex-1 truncate">{j.operation.replace(/_/g, " ")}</span>
                    <Badge status={j.status} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <div className="grid grid-cols-2 gap-3">
            <Link href="/clients" className="rounded-xl border border-slate-200/80 bg-white p-4 text-[13px] font-medium shadow-card hover:border-brand-200 dark:border-slate-800 dark:bg-slate-900/70">
              <Building2 className="mb-2 h-5 w-5 text-brand-600" /> Clients
            </Link>
            <Link href="/libraries" className="rounded-xl border border-slate-200/80 bg-white p-4 text-[13px] font-medium shadow-card hover:border-brand-200 dark:border-slate-800 dark:bg-slate-900/70">
              <Library className="mb-2 h-5 w-5 text-brand-600" /> Libraries
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
