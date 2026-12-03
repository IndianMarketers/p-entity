"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, Plus, Upload } from "lucide-react";
import { Badge, Button, Card, ConfirmDialog, Dialog, Field, Input, Notice, PageHeader, Select, TagInput, Textarea, Checkbox } from "@/components/ui";
import { DataTable, EditableText } from "@/components/data-table";
import { ImportWizard } from "@/components/import-wizard";
import { AiPanel } from "@/components/ai-panel";
import { useAction } from "@/components/rpc";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function LibraryVersionView({ library, version, entities, families, versions, industry }: { library: any; version: any; entities: any[]; families: any[]; versions: any[]; industry: any }) {
  const draft = version.status === "draft";
  const { run, busy } = useAction();
  const router = useRouter();
  const [importOpen, setImportOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [famName, setFamName] = useState("");
  const [del, setDel] = useState<string[] | null>(null);
  const [n, setN] = useState({ name: "", family: families[0]?.name ?? "", definition: "", attributes: [] as string[], aliases: [] as string[], role: "primary", level: "generic", audience: false });
  const upd = (id: string, patch: Record<string, unknown>) => run("library.updateEntity", { entityId: id, patch }, { success: "Saved" });

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href="/libraries" className="hover:underline">
            Industry libraries / {industry?.name}
          </Link>
        }
        title={`${library.name} · v${version.version}`}
        description={
          <span className="inline-flex items-center gap-2">
            <Badge status={version.status} /> {entities.length} entities in {families.length} families · source: {version.source}
            {!draft && (
              <span className="inline-flex items-center gap-1 text-slate-500">
                <Lock className="h-3 w-3" /> immutable master
              </span>
            )}
          </span>
        }
        actions={
          <>
            {versions.length > 1 && (
              <Select aria-label="Version" value={version.id} onChange={(e) => router.push(`/libraries/${e.target.value}`)} className="w-auto">
                {versions
                  .sort((a, b) => b.version - a.version)
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      v{v.version} ({v.status})
                    </option>
                  ))}
              </Select>
            )}
            {draft ? (
              <>
                <Button onClick={() => setImportOpen(true)}>
                  <Upload className="h-3.5 w-3.5" /> Import workbook
                </Button>
                <Button onClick={() => setAddOpen(true)}>
                  <Plus className="h-3.5 w-3.5" /> Add entity
                </Button>
                <Button variant="success" onClick={() => setPublishOpen(true)} disabled={!entities.length}>
                  Publish version
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                loading={busy === "library.newDraft"}
                onClick={async () => {
                  const id = await run<string>("library.newDraft", { versionId: version.id }, { success: "New draft version created", key: "library.newDraft" });
                  router.push(`/libraries/${id}`);
                }}
              >
                Create new draft version
              </Button>
            )}
          </>
        }
      />
      {version.importSummary && (
        <Notice tone="info">
          Last import: {String(version.importSummary.total)} rows, {String(version.importSummary.created)} entities created, {String(version.importSummary.rejected)} rejected.
        </Notice>
      )}
      {draft && (
        <div className="mb-4 grid gap-3 lg:grid-cols-2">
          <AiPanel operation="entity_families" title="1. Propose entity families" description="AI proposes industry-generic families (added to this draft)." params={{ libraryVersionId: version.id }} modes={["full"]} />
          <AiPanel
            operation="entity_library"
            title="2. Generate entities per family"
            description="Batched per family; existing names are avoided; duplicates are flagged."
            params={{ libraryVersionId: version.id }}
            modes={["missing_only", "full"]}
            disabledReason={families.length ? undefined : "Add or propose entity families first."}
          />
          <Card title="Entity families" className="lg:col-span-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {families.map((f) => (
                <Badge key={f.id}>
                  {f.name} ({entities.filter((e) => e.family === f.name).length})
                </Badge>
              ))}
              <Input className="h-7 w-48" placeholder="New family name" value={famName} onChange={(e) => setFamName(e.target.value)} />
              <Button
                size="xs"
                disabled={!famName.trim()}
                onClick={async () => {
                  await run("library.addFamily", { versionId: version.id, name: famName }, { success: "Family added" });
                  setFamName("");
                }}
              >
                Add family
              </Button>
            </div>
          </Card>
        </div>
      )}
      <DataTable
        rows={entities}
        rowId={(r) => r.id}
        storageKey="master-entities"
        bulkActions={
          draft
            ? (ids, clear) => (
                <Button size="xs" variant="danger" onClick={() => (setDel(ids), clear())}>
                  Remove from draft
                </Button>
              )
            : undefined
        }
        columns={[
          { key: "code", header: "Entity ID", value: (r) => r.code, width: 70 },
          { key: "name", header: "Entity", value: (r) => r.name, cell: (r) => (draft ? <EditableText value={r.name} onSave={(v) => upd(r.id, { name: v })} /> : <span className="font-medium">{r.name}</span>), width: 160 },
          { key: "family", header: "Family", value: (r) => r.family, filter: true, cell: (r) => (draft ? <EditableText value={r.family} onSave={(v) => upd(r.id, { family: v })} /> : r.family) },
          { key: "definition", header: "Definition", value: (r) => r.definition, cell: (r) => (draft ? <EditableText multiline value={r.definition} onSave={(v) => upd(r.id, { definition: v })} /> : <span className="text-slate-600 dark:text-slate-300">{r.definition}</span>), width: 280 },
          { key: "attributes", header: "Attributes", value: (r) => r.attributes.join("; "), cell: (r) => (draft ? <EditableText value={r.attributes.join("; ")} onSave={(v) => upd(r.id, { attributes: v.split(/[;,]/).map((x) => x.trim()).filter(Boolean) })} /> : r.attributes.join("; ")), width: 200 },
          { key: "aliases", header: "Aliases", value: (r) => r.aliases.join("; "), hidden: true },
          { key: "parent", header: "Parent", value: (r) => r.parentCode, hidden: true },
          { key: "level", header: "Level", value: (r) => r.level, filter: true },
          { key: "role", header: "Role", value: (r) => r.role, filter: true },
          { key: "appl", header: "Applicability", value: (r) => r.applicabilityType, hidden: true },
          { key: "aud", header: "Audience concept", value: (r) => (r.isAudienceConcept ? "Yes" : "No"), filter: true, hidden: true },
          { key: "source", header: "Source", value: (r) => r.source, filter: true },
          { key: "ref", header: "Original ref", value: (r) => r.originalRef, hidden: true },
        ]}
      />
      {draft && <ImportWizard open={importOpen} onClose={() => setImportOpen(false)} kind="master_entities" action="library.import" scope={{ versionId: version.id }} />}
      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add master entity"
        footer={
          <Button
            variant="primary"
            disabled={!n.name.trim()}
            loading={busy === "library.addEntities"}
            onClick={async () => {
              await run(
                "library.addEntities",
                { versionId: version.id, items: [{ name: n.name, family: n.family, definition: n.definition, attributes: n.attributes, aliases: n.aliases, role: n.audience ? "contextual" : n.role, level: n.level }] },
                { success: (r: { duplicates: unknown[] }) => (r.duplicates.length ? "Added - duplicate name flagged" : "Entity added"), key: "library.addEntities" },
              );
              setAddOpen(false);
              setN({ ...n, name: "", definition: "", attributes: [], aliases: [] });
            }}
          >
            Add
          </Button>
        }
      >
        <div className="space-y-3">
          <Field label="Entity name" required>
            <Input value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} />
          </Field>
          <Field label="Family">
            <Input list="fams" value={n.family} onChange={(e) => setN({ ...n, family: e.target.value })} />
            <datalist id="fams">
              {families.map((f) => (
                <option key={f.id} value={f.name} />
              ))}
            </datalist>
          </Field>
          <Field label="Definition">
            <Textarea value={n.definition} onChange={(e) => setN({ ...n, definition: e.target.value })} />
          </Field>
          <Field label="Attributes">
            <TagInput value={n.attributes} onChange={(v) => setN({ ...n, attributes: v })} />
          </Field>
          <Field label="Aliases / synonyms">
            <TagInput value={n.aliases} onChange={(v) => setN({ ...n, aliases: v })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Level">
              <Select value={n.level} onChange={(e) => setN({ ...n, level: e.target.value })}>
                {["generic", "sub_entity", "specific_concept", "named_instance"].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </Select>
            </Field>
            <Field label="Role">
              <Select value={n.role} onChange={(e) => setN({ ...n, role: e.target.value })}>
                {["primary", "secondary", "attribute_concept", "contextual", "conditional"].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </Select>
            </Field>
          </div>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox checked={n.audience} onChange={(v) => setN({ ...n, audience: v })} /> Audience / persona concept (tagged distinctly, not a topic)
          </label>
        </div>
      </Dialog>
      <ConfirmDialog
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        title="Publish this version?"
        message="Published versions become immutable master libraries. Clients derive their own entity sets from them; further edits need a new draft version."
        confirmLabel="Publish"
        onConfirm={async () => void (await run("library.publish", { versionId: version.id }, { success: "Version published" }))}
      />
      <ConfirmDialog
        open={!!del}
        onClose={() => setDel(null)}
        destructive
        title={`Remove ${del?.length} entities from this draft?`}
        message="This only affects the unpublished draft. Published masters and client entity sets are untouched."
        confirmLabel="Remove"
        onConfirm={async () => void (await run("library.deleteDraftEntities", { versionId: version.id, entityIds: del }, { success: "Removed from draft" }))}
      />
    </>
  );
}
