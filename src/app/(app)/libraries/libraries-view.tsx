"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Badge, Button, Card, Dialog, EmptyState, Field, Input, Select, TagInput, Textarea } from "@/components/ui";
import { useAction } from "@/components/rpc";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function LibrariesView({ industries, libraries }: { industries: any[]; libraries: any[] }) {
  const { run, busy } = useAction();
  const router = useRouter();
  const [indDialog, setIndDialog] = useState<any | null>(null);
  const [libOpen, setLibOpen] = useState(false);
  const [lib, setLib] = useState({ industryId: industries[0]?.id ?? "", name: "", description: "" });
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <Card
        title="Industries"
        description="Layer 2 configuration reused by every client in the industry."
        actions={
          <Button size="sm" onClick={() => setIndDialog({ name: "", description: "", journeyStages: [], contentGenres: [], restrictions: "" })}>
            <Plus className="h-3.5 w-3.5" /> Industry
          </Button>
        }
      >
        {industries.length === 0 ? (
          <EmptyState title="No industries" />
        ) : (
          <ul className="space-y-2">
            {industries.map((i) => (
              <li key={i.id} className="rounded-md border border-slate-200 p-2.5 dark:border-slate-700">
                <div className="flex items-center justify-between">
                  <div className="font-medium">{i.name}</div>
                  <Button size="xs" variant="ghost" onClick={() => setIndDialog(i)}>
                    Edit
                  </Button>
                </div>
                <div className="mt-1 text-[11px] text-slate-500">Journey: {i.journeyStages.join(" → ") || "not configured"}</div>
                <div className="text-[11px] text-slate-500">Genres: {i.contentGenres.join(", ") || "not configured"}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card
        title="Entity libraries"
        className="lg:col-span-2"
        actions={
          <Button size="sm" variant="primary" disabled={!industries.length} onClick={() => setLibOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> New library
          </Button>
        }
      >
        {libraries.length === 0 ? (
          <EmptyState title="No libraries yet" description="Generate one with AI, import an existing workbook, or add entities manually." />
        ) : (
          <div className="space-y-3">
            {libraries.map((l) => (
              <div key={l.id} className="rounded-md border border-slate-200 p-3 dark:border-slate-700">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="font-medium">{l.name}</div>
                  <Badge>{l.industry.name}</Badge>
                </div>
                {l.description && <p className="mt-0.5 text-xs text-slate-500">{l.description}</p>}
                <div className="mt-2 flex flex-wrap gap-2">
                  {l.versions.map((v: any) => (
                    <Link key={v.id} href={`/libraries/${v.id}`} className="flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 text-xs hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">
                      v{v.version} <Badge status={v.status} /> {v.entityCount} entities
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
      <Dialog
        open={!!indDialog}
        onClose={() => setIndDialog(null)}
        title={indDialog?.id ? "Edit industry" : "New industry"}
        footer={
          <Button
            variant="primary"
            loading={busy === "industry.upsert"}
            onClick={async () => {
              await run("industry.upsert", indDialog, { success: "Industry saved", key: "industry.upsert" });
              setIndDialog(null);
            }}
          >
            Save
          </Button>
        }
      >
        {indDialog && (
          <div className="space-y-3">
            <Field label="Name" required>
              <Input value={indDialog.name} onChange={(e) => setIndDialog({ ...indDialog, name: e.target.value })} />
            </Field>
            <Field label="Description">
              <Textarea value={indDialog.description} onChange={(e) => setIndDialog({ ...indDialog, description: e.target.value })} />
            </Field>
            <Field label="Customer journey stages" hint="(in order)">
              <TagInput value={indDialog.journeyStages} onChange={(v) => setIndDialog({ ...indDialog, journeyStages: v })} />
            </Field>
            <Field label="Content genres">
              <TagInput value={indDialog.contentGenres} onChange={(v) => setIndDialog({ ...indDialog, contentGenres: v })} />
            </Field>
            <Field label="Industry-specific restrictions">
              <Textarea value={indDialog.restrictions} onChange={(e) => setIndDialog({ ...indDialog, restrictions: e.target.value })} />
            </Field>
          </div>
        )}
      </Dialog>
      <Dialog
        open={libOpen}
        onClose={() => setLibOpen(false)}
        title="New entity library"
        footer={
          <Button
            variant="primary"
            disabled={!lib.name || !lib.industryId}
            loading={busy === "library.create"}
            onClick={async () => {
              const r = await run<{ versionId: string }>("library.create", lib, { success: "Library created (draft v1)", key: "library.create" });
              setLibOpen(false);
              router.push(`/libraries/${r.versionId}`);
            }}
          >
            Create draft
          </Button>
        }
      >
        <div className="space-y-3">
          <Field label="Industry" required>
            <Select value={lib.industryId} onChange={(e) => setLib({ ...lib, industryId: e.target.value })}>
              {industries.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Library name" required hint='(e.g. "Real Estate Framework v1")'>
            <Input value={lib.name} onChange={(e) => setLib({ ...lib, name: e.target.value })} />
          </Field>
          <Field label="Description">
            <Textarea value={lib.description} onChange={(e) => setLib({ ...lib, description: e.target.value })} />
          </Field>
        </div>
      </Dialog>
    </div>
  );
}
