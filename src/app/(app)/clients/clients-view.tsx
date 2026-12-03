"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Badge, Button, Dialog, EmptyState } from "@/components/ui";
import { DataTable } from "@/components/data-table";
import { ClientForm, EMPTY_CLIENT } from "@/components/client-form";
import { useAction } from "@/components/rpc";
import { useApp } from "@/components/app-shell";

interface ClientRow {
  id: string;
  name: string;
  websiteUrl: string;
  industryName: string;
  entitySetStatus: string;
  isDemo: boolean;
  projects: Array<{ id: string; name: string }>;
  createdAt: string;
}

export function ClientsView({ clients, industries }: { clients: ClientRow[]; industries: Array<{ id: string; name: string }> }) {
  const [open, setOpen] = useState(false);
  const { run, busy } = useAction();
  const router = useRouter();
  const { role } = useApp();
  return (
    <>
      <DataTable
        rows={clients}
        rowId={(r) => r.id}
        storageKey="clients"
        toolbar={
          <Button variant="primary" size="sm" onClick={() => setOpen(true)} disabled={role === "viewer"}>
            <Plus className="h-3.5 w-3.5" /> New client
          </Button>
        }
        empty={<EmptyState title="No clients yet" description="Create your first client to start building its entity framework." action={<Button variant="primary" onClick={() => setOpen(true)}>New client</Button>} />}
        columns={[
          {
            key: "name",
            header: "Client",
            value: (r) => r.name,
            cell: (r) => (
              <Link href={`/clients/${r.id}`} className="font-medium text-brand-700 hover:underline dark:text-brand-100">
                {r.name} {r.isDemo && <Badge className="ml-1">Demo</Badge>}
              </Link>
            ),
          },
          { key: "industry", header: "Industry", value: (r) => r.industryName, filter: true },
          { key: "website", header: "Website", value: (r) => r.websiteUrl },
          { key: "entities", header: "Entity set", value: (r) => r.entitySetStatus, cell: (r) => <Badge status={r.entitySetStatus === "in_review" ? "requires_review" : r.entitySetStatus} />, filter: true },
          {
            key: "projects",
            header: "Projects",
            value: (r) => r.projects.map((p) => p.name).join(", "),
            cell: (r) => (
              <div className="flex flex-wrap gap-1">
                {r.projects.map((p) => (
                  <Link key={p.id} href={`/p/${p.id}`} className="rounded bg-slate-100 px-1.5 py-0.5 text-xs hover:bg-brand-50 dark:bg-slate-800">
                    {p.name}
                  </Link>
                ))}
              </div>
            ),
          },
        ]}
      />
      <Dialog open={open} onClose={() => setOpen(false)} title="New client" wide>
        <ClientForm
          initial={EMPTY_CLIENT}
          industries={industries}
          submitLabel="Create client"
          busy={!!busy}
          onSubmit={async (v) => {
            const id = await run<string>("client.create", v, { success: "Client created" });
            setOpen(false);
            router.push(`/clients/${id}`);
          }}
        />
      </Dialog>
    </>
  );
}
