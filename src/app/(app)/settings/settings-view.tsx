"use client";
import { useState } from "react";
import { Badge, Button, Card, Checkbox, Field, Input, KV, Notice, PageHeader, Select, Tabs, humanize } from "@/components/ui";
import { useAction } from "@/components/rpc";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function SettingsView({ isAdmin, currentUserId, ai, providers, envProvider, usage, jobs, members, clients, access, system }: any) {
  const { run, busy } = useAction();
  const [tab, setTab] = useState("ai");
  const [s, setS] = useState(ai.settings);
  const [test, setTest] = useState<{ ok: boolean; message: string; latencyMs: number } | null>(null);
  const [nu, setNu] = useState({ email: "", name: "", password: "", role: "editor" });
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setS({ ...s, [k]: e.target.type === "number" ? Number(e.target.value) : e.target.value });
  const totalTokens = usage.byModel.reduce((a: number, r: any) => a + r.inputTokens + r.outputTokens, 0);
  return (
    <>
      <PageHeader title="Settings" description="AI provider configuration, usage and limits, team access and system information. API keys are read from server-side environment variables only and are never sent to the browser." />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "ai", label: "AI provider & limits" },
          { key: "usage", label: "AI usage & jobs" },
          { key: "users", label: "Team & access" },
          { key: "system", label: "System" },
        ]}
      />
      <div className="mt-4">
        {tab === "ai" && (
          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="Active provider" className="lg:col-span-2" description="Only the selected provider needs credentials. Consumer chat subscriptions (ChatGPT, Claude, Gemini apps) do not provide API access.">
              <div className="mb-3">
                {ai.status.configured ? (
                  <Notice tone="ok">
                    Using <b>{ai.status.provider}</b> · model <b>{ai.status.model}</b>
                    {ai.status.embeddingModel && ` · embeddings ${ai.status.embeddingModel}`}
                    {ai.status.supportsGrounding && " · search grounding enabled"}
                  </Notice>
                ) : (
                  <Notice tone="warn" title="AI generation unavailable">
                    {ai.status.provider === "none" ? "No provider selected." : `Missing: ${ai.status.missing.join(", ")}.`} Imports, manual editing, calculations, exports and the Manual AI import fallback all work without a key.
                  </Notice>
                )}
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Provider">
                  <Select value={s.provider} onChange={set("provider")} disabled={!isAdmin}>
                    <option value="env">From environment (AI_PROVIDER={envProvider})</option>
                    <option value="none">None (manual import only)</option>
                    {providers.map((p: any) => (
                      <option key={p.provider} value={p.provider}>
                        {p.provider} {p.configured ? "" : `(missing ${p.missing.join(", ")})`}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Model" hint="(blank = default)">
                  <Input value={s.model} onChange={set("model")} disabled={!isAdmin} placeholder={providers.find((p: any) => p.provider === (s.provider === "env" ? envProvider : s.provider))?.defaultModel ?? ""} />
                </Field>
                <Field label="Embedding model" hint="(blank = default)">
                  <Input value={s.embeddingModel} onChange={set("embeddingModel")} disabled={!isAdmin} />
                </Field>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-4">
                <Field label="Items per AI call" hint="(not a limit: everything is processed)">
                  <Input type="number" min={1} max={200} value={s.batchSize} onChange={set("batchSize")} disabled={!isAdmin} />
                </Field>
                <Field label="Concurrency">
                  <Input type="number" min={1} max={8} value={s.concurrency} onChange={set("concurrency")} disabled={!isAdmin} />
                </Field>
                <Field label="Max retries">
                  <Input type="number" min={0} max={10} value={s.maxRetries} onChange={set("maxRetries")} disabled={!isAdmin} />
                </Field>
                <Field label="Max records / job" hint="(0 = no limit)">
                  <Input type="number" min={0} value={s.maxRecordsPerJob} onChange={set("maxRecordsPerJob")} disabled={!isAdmin} />
                </Field>
                <Field label="Per-job token limit" hint="(0 = none)">
                  <Input type="number" min={0} value={s.perJobTokenLimit} onChange={set("perJobTokenLimit")} disabled={!isAdmin} />
                </Field>
                <Field label="Confirm jobs above" hint="(records)">
                  <Input type="number" min={0} value={s.confirmAboveRecords} onChange={set("confirmAboveRecords")} disabled={!isAdmin} />
                </Field>
                <Field label="Consolidation threshold" hint="(0.3-1)">
                  <Input type="number" step="0.01" min={0.3} max={1} value={s.consolidationThreshold} onChange={set("consolidationThreshold")} disabled={!isAdmin} />
                </Field>
                <Field label="Embedding threshold" hint="(0.5-1)">
                  <Input type="number" step="0.01" min={0.5} max={1} value={s.embeddingThreshold} onChange={set("embeddingThreshold")} disabled={!isAdmin} />
                </Field>
              </div>
              <label className="mt-3 flex items-center gap-2 text-xs">
                <Checkbox checked={s.useEmbeddings} onChange={(v) => setS({ ...s, useEmbeddings: v })} disabled={!isAdmin} /> Use embeddings for consolidation when the provider supports them
              </label>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="primary" disabled={!isAdmin} loading={busy === "settings.saveAi"} onClick={() => run("settings.saveAi", s, { success: "Settings saved", key: "settings.saveAi" })}>
                  Save settings
                </Button>
                <Button
                  disabled={!isAdmin || !ai.status.configured}
                  title={ai.status.configured ? "Sends a tiny request to the provider" : "Configure a provider first"}
                  loading={busy === "settings.testAi"}
                  onClick={async () => setTest(await run("settings.testAi", {}, { key: "settings.testAi", refresh: false }))}
                >
                  Test connectivity
                </Button>
                {!isAdmin && <span className="text-xs text-slate-500">Only workspace admins can change settings.</span>}
              </div>
              {test && (
                <div className="mt-3">
                  <Notice tone={test.ok ? "ok" : "error"}>
                    {test.message} ({test.latencyMs} ms)
                  </Notice>
                </div>
              )}
            </Card>
            <Card title="Provider credentials (server environment)">
              <ul className="space-y-2 text-[13px]">
                {providers.map((p: any) => (
                  <li key={p.provider} className="flex items-center justify-between">
                    <span>
                      {p.provider} <span className="text-[11px] text-slate-400">default {p.defaultModel}</span>
                    </span>
                    {p.configured ? <Badge status="approved">configured</Badge> : <Badge status="requires_review">{p.missing.join(", ")}</Badge>}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-[11px] text-slate-500">Set keys in <code>.env.local</code> (local) or your host&apos;s secret manager, then restart. Keys are never stored in the database or browser storage. Monetary cost estimates are not shown because provider pricing is not configured.</p>
            </Card>
          </div>
        )}
        {tab === "usage" && (
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Usage (last 30 days)" description="Token counts as returned by the provider. No cost is estimated.">
              <div className="mb-3 text-sm">
                Total tokens: <b className="tabular-nums">{totalTokens.toLocaleString()}</b>
              </div>
              <table className="w-full text-left text-[13px]">
                <thead className="text-[11px] text-slate-500 uppercase">
                  <tr>
                    <th>Provider</th>
                    <th>Model</th>
                    <th className="text-right">Requests</th>
                    <th className="text-right">Failed</th>
                    <th className="text-right">Cached</th>
                    <th className="text-right">In tokens</th>
                    <th className="text-right">Out tokens</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.byModel.map((r: any) => (
                    <tr key={r.provider + r.model} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="py-1">{r.provider}</td>
                      <td>{r.model}</td>
                      <td className="text-right tabular-nums">{r.requests}</td>
                      <td className="text-right tabular-nums">{r.failed}</td>
                      <td className="text-right tabular-nums">{r.cached}</td>
                      <td className="text-right tabular-nums">{r.inputTokens.toLocaleString()}</td>
                      <td className="text-right tabular-nums">{r.outputTokens.toLocaleString()}</td>
                    </tr>
                  ))}
                  {usage.byModel.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-3 text-xs text-slate-500">
                        No AI requests yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              <div className="mt-3 flex flex-wrap gap-2 text-xs">
                {usage.jobs.map((j: any) => (
                  <span key={j.status}>
                    <Badge status={j.status} /> {j.n}
                  </span>
                ))}
              </div>
            </Card>
            <Card title="Recent jobs" bodyClassName="p-0">
              <ul className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
                {jobs.map((j: any) => (
                  <li key={j.id} className="flex flex-wrap items-center gap-2 px-4 py-2">
                    <Badge status={j.status} /> <span className="font-medium">{humanize(j.operation)}</span>
                    <span className="text-slate-500">
                      {j.processedRecords}/{j.totalRecords} · {j.provider === "manual_import" ? "manual import" : `${j.provider} ${j.model}`}
                    </span>
                    <span className="ml-auto text-slate-400">{new Date(j.createdAt).toLocaleString()}</span>
                  </li>
                ))}
                {jobs.length === 0 && <li className="px-4 py-3 text-slate-500">No jobs yet.</li>}
              </ul>
            </Card>
          </div>
        )}
        {tab === "users" && (
          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="Members" className="lg:col-span-2" bodyClassName="p-0">
              <table className="w-full text-left text-[13px]">
                <thead className="bg-slate-50 text-[11px] text-slate-500 uppercase dark:bg-slate-800">
                  <tr>
                    <th className="px-4 py-2">User</th>
                    <th>Role</th>
                    <th>Client access (restricted role)</th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((m: any) => (
                    <tr key={m.userId} className="border-t border-slate-100 align-top dark:border-slate-800">
                      <td className="px-4 py-2">
                        <div className="font-medium">{m.name || m.email}</div>
                        <div className="text-xs text-slate-500">{m.email}</div>
                      </td>
                      <td className="py-2">
                        <Select aria-label="Role" className="h-7 w-auto text-xs" value={m.role} disabled={!isAdmin || m.userId === currentUserId || m.role === "owner"} onChange={(e) => run("users.setRole", { userId: m.userId, role: e.target.value }, { success: "Role updated" })}>
                          {m.role === "owner" && <option value="owner">owner</option>}
                          {["admin", "editor", "viewer", "restricted"].map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </Select>
                      </td>
                      <td className="py-2 pr-4">
                        {m.role === "restricted" ? (
                          <div className="flex flex-wrap gap-2 text-xs">
                            {clients.map((c: any) => {
                              const has = access.some((a: any) => a.userId === m.userId && a.clientId === c.id);
                              return (
                                <label key={c.id} className="flex items-center gap-1">
                                  <input type="checkbox" disabled={!isAdmin} checked={has} onChange={(e) => run("users.clientAccess", { userId: m.userId, clientId: c.id, grant: e.target.checked }, { success: "Access updated" })} />
                                  {c.name}
                                </label>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">all clients in workspace</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <Card title="Add member" description={system.authMode === "supabase" ? "Supabase mode: the user signs in with their Supabase credentials; no local password is stored." : "Local mode: set an initial password (min 10 characters) and share it securely."}>
              <div className="space-y-2">
                <Field label="Email">
                  <Input type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} disabled={!isAdmin} />
                </Field>
                <Field label="Name">
                  <Input value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} disabled={!isAdmin} />
                </Field>
                {system.authMode !== "supabase" && (
                  <Field label="Initial password">
                    <Input type="password" autoComplete="new-password" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} disabled={!isAdmin} />
                  </Field>
                )}
                <Field label="Role">
                  <Select value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })} disabled={!isAdmin}>
                    {["admin", "editor", "viewer", "restricted"].map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </Select>
                </Field>
                <Button
                  variant="primary"
                  disabled={!isAdmin || !nu.email}
                  onClick={async () => {
                    await run("users.add", { ...nu, password: nu.password || undefined }, { success: "Member added" });
                    setNu({ email: "", name: "", password: "", role: "editor" });
                  }}
                >
                  Add member
                </Button>
              </div>
            </Card>
          </div>
        )}
        {tab === "system" && (
          <Card title="System">
            <KV
              items={[
                ["Database", system.database === "pglite" ? "Embedded PostgreSQL (PGlite, local file)" : "PostgreSQL (DATABASE_URL)"],
                ["Authentication", system.authMode],
                ["Job runner", system.jobRunner === "inprocess" ? "In-process (Next.js server)" : "External worker (npm run worker)"],
                ["Context research provider", system.research],
                ["Scope boundary", "Automation ends at topic hypotheses + preliminary consolidation + export. SERP extraction, SEMrush, volumes, publishing are out of scope."],
              ]}
            />
          </Card>
        )}
      </div>
    </>
  );
}
