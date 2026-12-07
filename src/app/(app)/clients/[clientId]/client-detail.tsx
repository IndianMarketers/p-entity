"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Globe, Plus, Trash2, Upload } from "lucide-react";
import { Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, Field, Input, KV, Notice, PageHeader, Select, Tabs, TagInput, Textarea } from "@/components/ui";
import { ClientForm, type ClientFormValue } from "@/components/client-form";
import { ProjectForm, EMPTY_PROJECT } from "@/components/project-form";
import { AiPanel } from "@/components/ai-panel";
import { useAction, uploadForParse } from "@/components/rpc";
import { useToast } from "@/components/ui/toast";
import { useApp } from "@/components/app-shell";
import { StepGuide } from "@/components/step-guide";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Profile = { id: string; version: number; status: string; source: string; data: Record<string, unknown>; createdAt: string; approvedAt: string | null };

export function ClientDetail(props: {
  initialTab?: string;
  client: any;
  profiles: Profile[];
  profileFields: Array<{ key: string; label: string }>;
  industries: Array<{ id: string; name: string }>;
  libraries: any[];
  documents: Array<{ id: string; filename: string; kind: string; sourceUrl: string | null; textContent: string; chars: number; createdAt: string }>;
  projects: any[];
  dictionary: any[];
  entities: Array<{ id: string; code: string; name: string }>;
  reconcile: { counts: Record<string, number | null>; discrepancies: string[] };
}) {
  const { client } = props;
  const [tab, setTab] = useState(props.initialTab ?? "profile");
  const { active } = useApp();
  const [editOpen, setEditOpen] = useState(false);
  const [projOpen, setProjOpen] = useState(false);
  const { run, busy } = useAction();
  const router = useRouter();
  const approved = props.profiles.find((p) => p.status === "approved");
  const draft = props.profiles.find((p) => p.status === "draft");

  return (
    <>
      <PageHeader
        eyebrow="Client"
        title={client.name}
        description={
          <>
            {client.industryLabel} · {client.primaryOfferings} {client.isDemo && <Badge className="ml-1">Demonstration data</Badge>}
          </>
        }
        actions={
          <>
            <Button onClick={() => setEditOpen(true)}>Edit client</Button>
            <Button variant="primary" onClick={() => setProjOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> New project
            </Button>
          </>
        }
      />
      {active?.clientId === client.id ? (
        <StepGuide step="profile" />
      ) : (
        props.projects.length === 0 && <Notice tone="info">Start by creating a project (New project) - e.g. a city, outlet or product category. Then follow the numbered steps in the left menu.</Notice>
      )}
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "profile", label: "Business profile" },
          { key: "documents", label: "Documents & website", count: props.documents.length },
          { key: "projects", label: "Projects", count: props.projects.length },
          { key: "entityset", label: "Get entities from a library" },
          { key: "dictionary", label: "Words to ignore", count: props.dictionary.length },
        ]}
      />
      <div className="mt-4">
        {tab === "profile" && (
          <div className="space-y-4">
            <AiPanel
              operation="business_context"
              title="Fill the profile automatically"
              description="Uses only the client details and documents you added. Uncertain items are flagged for review."
              clientId={client.id}
              modes={["full"]}
            />
            {approved && !draft && <Notice tone="ok">Profile v{approved.version} approved {new Date(approved.approvedAt!).toLocaleDateString()}. Editing creates a new draft version.</Notice>}
            <ProfileEditor key={(draft ?? approved)?.id ?? "new"} clientId={client.id} fields={props.profileFields} profile={draft ?? approved ?? null} isDraft={!!draft || !approved} />
            <BuildFromProfile clientId={client.id} projectId={active && active.clientId === client.id ? active.projectId : null} projectName={active && active.clientId === client.id ? active.projectName : null} approved={!!approved} entityCount={props.entities.length} />
            {props.profiles.length > 0 && (
              <Card title="Profile versions">
                <ul className="space-y-1 text-xs">
                  {props.profiles.map((p) => (
                    <li key={p.id} className="flex items-center gap-2">
                      <span className="font-medium">v{p.version}</span> <Badge status={p.status} /> <span className="text-slate-500">source: {p.source.replace(/_/g, " ")}</span>
                      <span className="text-slate-400">{new Date(p.createdAt).toLocaleString()}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        )}
        {tab === "documents" && <Documents clientId={client.id} websiteUrl={client.websiteUrl} documents={props.documents} />}
        {tab === "projects" && (
          <Card title="Projects" actions={<Button size="sm" variant="primary" onClick={() => setProjOpen(true)}>New project</Button>}>
            {props.projects.length === 0 ? (
              <EmptyState title="No projects" description="A project can be a city, locality, outlet, product category, audience segment or any business context." />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {props.projects.map((p) => (
                  <Link key={p.id} href={`/p/${p.id}`} className="rounded-lg border border-slate-200 p-3 hover:border-brand-200 hover:bg-brand-50/40 dark:border-slate-700 dark:hover:bg-slate-800">
                    <div className="font-medium">{p.name}</div>
                    <div className="text-xs text-slate-500">{p.projectType.replace(/_/g, " ")} {p.city && `· ${p.city}`}</div>
                    {p.targetUrl && <div className="mt-1 truncate text-[11px] text-slate-400">{p.targetUrl}</div>}
                  </Link>
                ))}
              </div>
            )}
          </Card>
        )}
        {tab === "entityset" && <EntitySetSource client={client} libraries={props.libraries} reconcile={props.reconcile} />}
        {tab === "dictionary" && <Dictionary clientId={client.id} rows={props.dictionary} entities={props.entities} />}
      </div>
      <Dialog open={editOpen} onClose={() => setEditOpen(false)} title="Edit client" wide>
        <ClientForm
          initial={client as ClientFormValue}
          industries={props.industries}
          submitLabel="Save changes"
          busy={!!busy}
          onSubmit={async (v) => {
            await run("client.update", { clientId: client.id, data: v }, { success: "Client updated" });
            setEditOpen(false);
          }}
        />
      </Dialog>
      <Dialog open={projOpen} onClose={() => setProjOpen(false)} title="New project" wide>
        <ProjectForm
          initial={EMPTY_PROJECT}
          submitLabel="Create project"
          busy={!!busy}
          onSubmit={async (v) => {
            const id = await run<string>("project.create", { clientId: client.id, data: v }, { success: "Project created" });
            setProjOpen(false);
            router.push(`/p/${id}`);
          }}
        />
      </Dialog>
    </>
  );
}

/** After the profile is approved: let AI build the entity list and the decision factors from it. */
function BuildFromProfile({ clientId, projectId, projectName, approved, entityCount }: { clientId: string; projectId: string | null; projectName: string | null; approved: boolean; entityCount: number }) {
  const notYet = approved ? undefined : "Approve the business profile above first - everything below is built from it.";
  return (
    <Card
      title="Next: let AI build the entities and decision factors"
      description={`Built from this business profile${projectName ? ` and the ${projectName} project` : " and the client's projects"} - no industry library needed. Everything arrives as a draft for you to review. No API key or quota left? Use “Copy prompt / paste answer” with ChatGPT, Gemini or Claude.`}
    >
      <div className="grid gap-3 lg:grid-cols-2">
        <AiPanel
          operation="client_entities"
          title="1. Generate all entities"
          description={entityCount ? `${entityCount} entities already - running again only adds missing ones.` : "Every concept customers check before buying: documents, costs, location, process…"}
          clientId={clientId}
          projectId={projectId}
          modes={["full"]}
          disabledReason={notYet}
          resultHint="Review them in step 2, Entities."
        />
        <AiPanel
          operation="decision_variables"
          title="2. Generate decision factors"
          description="What buyers weigh when deciding, with % weights that total 100."
          clientId={clientId}
          projectId={projectId}
          modes={["full"]}
          disabledReason={notYet}
          resultHint="Review and approve them in step 3, Decision factors."
        />
      </div>
    </Card>
  );
}

function ProfileEditor({ clientId, fields, profile, isDraft }: { clientId: string; fields: Array<{ key: string; label: string }>; profile: Profile | null; isDraft: boolean }) {
  const { run, busy } = useAction();
  const [data, setData] = useState<Record<string, unknown>>(profile?.data ?? {});
  const review = (data.requires_review as Array<{ field: string; reason: string }>) ?? [];
  const reviewFor = (k: string) => review.filter((r) => r.field === k);
  return (
    <Card
      title={profile ? `Profile v${profile.version} (${profile.status})` : "New Business Context Profile"}
      description={profile ? `Source: ${profile.source.replace(/_/g, " ")}. Edit any field, click Save draft, then Approve.` : "Type the details yourself, or use “Generate with AI” above to fill them."}
      actions={
        <>
          <Button size="sm" loading={busy === "profile.save"} onClick={() => run("profile.save", { clientId, data }, { success: "Draft saved", key: "profile.save" })}>
            Save draft
          </Button>
          {profile && isDraft && (
            <Button size="sm" variant="success" loading={busy === "profile.approve"} onClick={() => run("profile.approve", { clientId, profileId: profile.id }, { success: "Profile approved", key: "profile.approve" })}>
              Approve profile
            </Button>
          )}
        </>
      }
    >
      <div className="grid gap-3 md:grid-cols-2">
        {fields.map((f) => {
          const v = data[f.key];
          const isList = Array.isArray(v) || ["primary_offerings", "secondary_offerings", "customer_types", "customer_problems", "purchase_journey", "business_goals", "excluded_subject_areas", "target_page_types", "content_opportunities"].includes(f.key);
          const flags = reviewFor(f.key);
          return (
            <div key={f.key}>
              <div className="mb-1 flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                {f.label}
                {flags.length > 0 && <Badge status="requires_review" title={flags.map((x) => x.reason).join("; ")}>Requires Review</Badge>}
              </div>
              {isList ? (
                <TagInput value={(v as string[]) ?? []} onChange={(nv) => setData({ ...data, [f.key]: nv })} placeholder="Type and press Enter" />
              ) : (
                <Textarea value={(v as string) ?? ""} onChange={(e) => setData({ ...data, [f.key]: e.target.value })} className="min-h-[48px]" />
              )}
              {flags.map((x, i) => (
                <div key={i} className="mt-0.5 text-[11px] text-amber-700">
                  {x.reason}
                </div>
              ))}
            </div>
          );
        })}
      </div>
      {review.length > 0 && (
        <div className="mt-3 flex items-center gap-2">
          <Notice tone="warn">{review.length} item(s) flagged Requires Review by extraction.</Notice>
          <Button size="xs" variant="ghost" onClick={() => setData({ ...data, requires_review: [] })}>
            Mark all reviewed
          </Button>
        </div>
      )}
    </Card>
  );
}

function Documents({ clientId, websiteUrl, documents }: { clientId: string; websiteUrl: string; documents: Array<{ id: string; filename: string; kind: string; sourceUrl: string | null; textContent: string; chars: number; createdAt: string }> }) {
  const { run, busy } = useAction();
  const { push } = useToast();
  const [url, setUrl] = useState(websiteUrl);
  const [pasteName, setPasteName] = useState("");
  const [pasteText, setPasteText] = useState("");
  const [del, setDel] = useState<string | null>(null);
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4">
        <Card title="Extract public website text" description="Only user-approved public http(s) URLs. Private networks, metadata endpoints and robots.txt-disallowed pages are refused.">
          <div className="flex gap-2">
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
            <Button variant="primary" loading={busy === "client.extractWebsite"} onClick={() => run("client.extractWebsite", { clientId, url }, { success: (r: { chars: number }) => `Extracted ${r.chars} characters`, key: "client.extractWebsite" })}>
              <Globe className="h-3.5 w-3.5" /> Extract
            </Button>
          </div>
          <p className="mt-2 text-[11px] text-slate-500">If extraction fails, paste the content manually below.</p>
        </Card>
        <Card title="Upload supporting file" description="XLSX, CSV, TXT, Markdown or JSON. Content is treated as untrusted data.">
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-slate-300 py-6 text-xs hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">
            <Upload className="h-4 w-4" /> Choose file
            <input
              type="file"
              className="sr-only"
              accept=".xlsx,.csv,.txt,.md,.markdown,.json"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  const r = await uploadForParse(f);
                  const text = r.kind === "text" ? r.text : r.sheets.map((s) => `# ${s.name}\n${s.headers.join("\t")}\n${s.rows.map((row) => s.headers.map((h) => row[h]).join("\t")).join("\n")}`).join("\n\n");
                  await run("client.addDocument", { clientId, filename: f.name, text, kind: "upload" }, { success: "Document added" });
                } catch (err) {
                  push({ kind: "error", title: "Upload failed", detail: (err as Error).message });
                } finally {
                  e.target.value = "";
                }
              }}
            />
          </label>
        </Card>
        <Card title="Paste text">
          <Field label="Title">
            <Input value={pasteName} onChange={(e) => setPasteName(e.target.value)} />
          </Field>
          <Textarea className="mt-2 h-32" value={pasteText} onChange={(e) => setPasteText(e.target.value)} />
          <Button
            className="mt-2"
            variant="primary"
            disabled={!pasteText.trim()}
            loading={busy === "client.addDocument"}
            onClick={async () => {
              await run("client.addDocument", { clientId, filename: pasteName || "Pasted text", text: pasteText, kind: "pasted" }, { success: "Text added", key: "client.addDocument" });
              setPasteText("");
              setPasteName("");
            }}
          >
            Add text
          </Button>
        </Card>
      </div>
      <Card title="Business documents" className="lg:col-span-2" bodyClassName="p-0">
        {documents.length === 0 ? (
          <div className="p-4">
            <EmptyState title="No documents yet" description="Documents feed the Business Context Extraction." />
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {documents.map((d) => (
              <li key={d.id} className="flex gap-3 px-4 py-3">
                <FileText className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium">
                    {d.filename} <Badge>{d.kind.replace(/_/g, " ")}</Badge> <span className="text-[11px] font-normal text-slate-400">{d.chars.toLocaleString()} chars</span>
                  </div>
                  {d.sourceUrl && <div className="truncate text-[11px] text-slate-500">{d.sourceUrl}</div>}
                  <p className="mt-1 line-clamp-2 text-xs text-slate-500">{d.textContent}</p>
                </div>
                <Button size="xs" variant="ghost" aria-label="Delete document" onClick={() => setDel(d.id)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} destructive title="Delete document?" message="The document text will be removed from this client. Existing profile versions are not changed." confirmLabel="Delete" onConfirm={async () => void (await run("client.deleteDocument", { clientId, docId: del }, { success: "Document deleted" }))} />
    </div>
  );
}

function EntitySetSource({ client, libraries, reconcile }: { client: any; libraries: any[]; reconcile: { counts: Record<string, number | null>; discrepancies: string[] } }) {
  const { run, busy } = useAction();
  const published = libraries.flatMap((l) => l.versions.filter((v: any) => v.status === "published").map((v: any) => ({ id: v.id, label: `${l.name} v${v.version} (${v.entityCount} entities) - ${l.industry.name}` })));
  const [versionId, setVersionId] = useState(client.baseLibraryVersionId ?? published[0]?.id ?? "");
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Get entities from a library" description="Copies the library's entities into this client as “pending review”. The library itself is never changed. Running it again only adds missing ones.">
        {published.length === 0 ? (
          <EmptyState title="No published libraries" description="Create and publish an industry library first." action={<Link href="/libraries" className="text-sm text-brand-600 underline">Industry libraries</Link>} />
        ) : (
          <div className="flex flex-wrap gap-2">
            <Select value={versionId} onChange={(e) => setVersionId(e.target.value)} className="flex-1">
              {published.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
            <Button variant="primary" loading={busy === "entities.derive"} onClick={() => run("entities.derive", { clientId: client.id, versionId }, { success: (r: { created: number; skipped: number }) => `${r.created} entities added, ${r.skipped} already present`, key: "entities.derive" })}>
              Copy entities to this client
            </Button>
          </div>
        )}
        <div className="mt-4 space-y-3">
          <AiPanel
            operation="entity_library"
            title="Suggest extra entities for this client"
            description="Needs an approved business profile. Suggestions wait for your decision in Prompts → New entity suggestions."
            buttonLabel="Suggest"
            clientId={client.id}
            modes={["full"]}
            compact
          />
        </div>
      </Card>
      <Card title="Count reconciliation" description="Actual counts from stored records. Expected counts are never forced; discrepancies are flagged and source records preserved.">
        <KV items={Object.entries(reconcile.counts).map(([k, v]) => [k.replace(/([A-Z])/g, " $1"), v === null ? "n/a" : String(v)])} />
        {reconcile.discrepancies.length > 0 ? (
          <div className="mt-3 space-y-1">
            {reconcile.discrepancies.map((d, i) => (
              <Notice key={i} tone="warn">
                {d}
              </Notice>
            ))}
          </div>
        ) : (
          <Notice tone="ok">No discrepancies.</Notice>
        )}
      </Card>
    </div>
  );
}

function Dictionary({ clientId, rows, entities }: { clientId: string; rows: any[]; entities: Array<{ id: string; code: string; name: string }> }) {
  const { run, busy } = useAction();
  const [term, setTerm] = useState("");
  const [treatment, setTreatment] = useState("project_name");
  const [entityId, setEntityId] = useState("");
  const [note, setNote] = useState("");
  return (
    <Card title="Words to ignore (project / brand names)" description='Words that must never become entities, e.g. "Marina" inside the project name "Codename Nagpur Marina". Used when mapping prompts.'>
      <div className="grid gap-2 sm:grid-cols-5">
        <Input placeholder="Term" value={term} onChange={(e) => setTerm(e.target.value)} />
        <Select value={treatment} onChange={(e) => setTreatment(e.target.value)}>
          <option value="project_name">Project / brand name</option>
          <option value="exclude">Exclude concept</option>
          <option value="map_to_entity">Map to entity</option>
        </Select>
        <Select value={entityId} onChange={(e) => setEntityId(e.target.value)}>
          <option value="">(no mapped entity)</option>
          {entities.map((e) => (
            <option key={e.id} value={e.id}>
              {e.code} {e.name}
            </option>
          ))}
        </Select>
        <Input placeholder="Note" value={note} onChange={(e) => setNote(e.target.value)} />
        <Button
          variant="primary"
          disabled={!term.trim()}
          loading={busy === "dictionary.upsert"}
          onClick={async () => {
            await run("dictionary.upsert", { clientId, term, treatment, mappedClientEntityId: entityId || null, note }, { success: "Saved", key: "dictionary.upsert" });
            setTerm("");
            setNote("");
          }}
        >
          Add term
        </Button>
      </div>
      <table className="mt-4 w-full text-left text-[13px]">
        <thead className="text-[11px] text-slate-500 uppercase">
          <tr>
            <th className="py-1">Term</th>
            <th>Treatment</th>
            <th>Mapped entity</th>
            <th>Note</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-slate-100 dark:border-slate-800">
              <td className="py-1.5 font-medium">{r.term}</td>
              <td>{r.treatment.replace(/_/g, " ")}</td>
              <td>{entities.find((e) => e.id === r.mappedClientEntityId)?.name ?? "-"}</td>
              <td className="text-slate-500">{r.note}</td>
              <td className="text-right">
                <Button size="xs" variant="ghost" onClick={() => run("dictionary.delete", { clientId, id: r.id }, { success: "Removed" })}>
                  Remove
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
