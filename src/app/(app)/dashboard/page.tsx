import Link from "next/link";
import { ArrowRight, Building2, FolderPlus, ListChecks, Library, CheckCircle2 } from "lucide-react";
import { pageCtx, plain, activeProjectId } from "@/server/page";
import { agencyDashboard, projectStages } from "@/server/services/dashboard";
import { Badge, EmptyState } from "@/components/ui";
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

  const today = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });
  const pending = (
    [
      ["Business profiles to approve", d.pending.profiles],
      ["Entities to approve", d.pending.entities],
      ["New entity suggestions", d.pending.candidates],
      ["Relationships to approve", d.pending.relationships],
      ["Similar topic groups", d.pending.clusters],
    ] as Array<[string, number]>
  ).filter(([, n]) => n > 0);

  return (
    <div className="space-y-8">
      {/* Greeting + continue */}
      <section className="flex flex-wrap items-end justify-between gap-6 border-b border-slate-200 pb-6 dark:border-slate-800">
        <div>
          <div className="text-xs text-slate-500">{today}</div>
          <h1 className="font-display mt-1 text-[32px] leading-tight font-semibold text-slate-900 dark:text-white">
            {greet}, {firstName}.
          </h1>
          <p className="mt-1 text-[13.5px] text-slate-600 dark:text-slate-400">Pick a project, work through the 10 steps, then download the Excel file for your SEO team.</p>
        </div>
        {current && cp ? (
          <Link href={stepHref(cp.next, current.id, current.clientId)} className="group block w-full rounded-md border border-slate-300 bg-white px-4 py-3 hover:border-slate-500 sm:w-auto sm:min-w-[320px] dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-500">
            <div className="text-[11px] text-slate-500">Continue where you left off</div>
            <div className="mt-0.5 truncate text-[14px] font-semibold text-slate-900 dark:text-white">
              {current.clientName} / {current.name}
            </div>
            <div className="mt-2 flex items-center justify-between gap-3 text-[13px] text-slate-700 dark:text-slate-300">
              <span>
                Step {cp.nextIdx + 1} of {STEPS.length}: {cp.next.label}
              </span>
              <ArrowRight className="h-4 w-4 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-slate-700" />
            </div>
          </Link>
        ) : (
          <Link href="/clients" className="inline-flex h-9 items-center gap-2 rounded-md bg-brand-700 px-4 text-[13px] font-medium text-white hover:bg-brand-800">
            <Building2 className="h-4 w-4" /> Create your first client
          </Link>
        )}
      </section>

      {/* Numbers - one quiet row */}
      <dl className="grid grid-cols-2 gap-y-4 lg:grid-cols-4 lg:divide-x lg:divide-slate-200 dark:lg:divide-slate-800">
        {(
          [
            ["Clients", d.totals.clients, null],
            ["Projects", d.totals.projects, `${d.totals.completedTopicProjects} with approved topics`],
            ["Industry libraries", d.totals.libraries, null],
            ["Waiting for your review", d.totals.pendingApprovals, null],
          ] as Array<[string, number, string | null]>
        ).map(([label, value, hint], i) => (
          <div key={label} className={i > 0 ? "lg:pl-6" : ""}>
            <dt className="text-xs text-slate-500">{label}</dt>
            <dd className={`font-display text-[28px] leading-tight tabular-nums ${label.startsWith("Waiting") && value > 0 ? "text-amber-700 dark:text-amber-400" : "text-slate-900 dark:text-white"}`}>{value}</dd>
            {hint && <dd className="text-[11px] text-slate-500">{hint}</dd>}
          </div>
        ))}
      </dl>

      <div className="grid gap-8 xl:grid-cols-3">
        {/* Projects */}
        <div className="xl:col-span-2">
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="font-display text-[19px] font-semibold">Your projects</h2>
            <Link href="/clients" className="inline-flex items-center gap-1 text-[13px] text-brand-700 hover:underline dark:text-brand-300">
              <FolderPlus className="h-3.5 w-3.5" /> New project
            </Link>
          </div>
          {d.projects.length === 0 ? (
            <EmptyState title="No projects yet" description="Create a client, then add a project - a city, an outlet or a product category." action={<Link className="text-sm font-medium text-brand-700 underline" href="/clients">Go to clients</Link>} />
          ) : (
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
              {d.projects.map((p) => {
                const g = prog.get(p.id)!;
                const pct = Math.round((g.done / STEPS.length) * 100);
                return (
                  <li key={p.id}>
                    <Link href={`/p/${p.id}`} className="group grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-2 px-4 py-3.5 hover:bg-slate-50 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] dark:hover:bg-slate-800/50">
                      <div className="min-w-0">
                        <div className="truncate text-[11px] text-slate-500">{p.clientName}</div>
                        <div className="truncate text-[14px] font-semibold text-slate-900 dark:text-white">{p.name}</div>
                        <div className="mt-0.5 text-[12px] text-slate-500">
                          {p.topics} topics · {p.approvedTopics} approved
                        </div>
                      </div>
                      <div className="order-3 col-span-2 min-w-0 sm:order-none sm:col-span-1">
                        <div className="flex items-center gap-2">
                          <div className="h-[3px] flex-1 bg-slate-200 dark:bg-slate-800">
                            <div className="h-full bg-emerald-700 dark:bg-emerald-500" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="w-14 text-right text-[11px] text-slate-500 tabular-nums">
                            {g.done} of {STEPS.length}
                          </span>
                        </div>
                        <div className="mt-1 truncate text-[12px] text-slate-600 dark:text-slate-400">
                          {g.done === STEPS.length ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" /> All steps done
                            </span>
                          ) : (
                            <>Next: {g.next.label}</>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        {g.needsReview > 0 && <Badge status="requires_review">{g.needsReview} to review</Badge>}
                        <ArrowRight className="h-4 w-4 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-slate-600" />
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Right column */}
        <div className="space-y-8">
          <section>
            <h2 className="font-display mb-3 text-[19px] font-semibold">Waiting for your review</h2>
            {pending.length === 0 ? (
              <p className="text-[13px] text-slate-500">Nothing waiting.</p>
            ) : (
              <ul className="divide-y divide-slate-200 border-y border-slate-200 text-[13px] dark:divide-slate-800 dark:border-slate-800">
                {pending.map(([label, n]) => (
                  <li key={label} className="flex items-center justify-between py-2">
                    <span className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                      <ListChecks className="h-4 w-4 text-slate-400" strokeWidth={1.75} />
                      {label}
                    </span>
                    <span className="font-semibold text-amber-700 tabular-nums dark:text-amber-400">{n}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h2 className="font-display mb-3 text-[19px] font-semibold">Recent AI runs</h2>
            {d.recentJobs.length === 0 ? (
              <p className="text-[13px] text-slate-500">No AI runs yet.</p>
            ) : (
              <ul className="divide-y divide-slate-200 border-y border-slate-200 text-[13px] dark:divide-slate-800 dark:border-slate-800">
                {d.recentJobs.slice(0, 6).map((j) => (
                  <li key={j.id} className="flex items-center gap-2 py-2">
                    <span className="min-w-0 flex-1 truncate capitalize text-slate-700 dark:text-slate-300">{j.operation.replace(/_/g, " ")}</span>
                    <Badge status={j.status} />
                  </li>
                ))}
              </ul>
            )}
          </section>
          <div className="flex gap-5 text-[13px]">
            <Link href="/clients" className="inline-flex items-center gap-1.5 text-brand-700 hover:underline dark:text-brand-300">
              <Building2 className="h-4 w-4" strokeWidth={1.75} /> All clients
            </Link>
            <Link href="/libraries" className="inline-flex items-center gap-1.5 text-brand-700 hover:underline dark:text-brand-300">
              <Library className="h-4 w-4" strokeWidth={1.75} /> Industry libraries
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
