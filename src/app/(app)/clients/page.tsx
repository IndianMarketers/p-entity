import { pageCtx, plain } from "@/server/page";
import { listClients } from "@/server/services/clients";
import { listIndustries } from "@/server/services/libraries";
import { PageHeader } from "@/components/ui";
import { ClientsView } from "./clients-view";

export const metadata = { title: "Clients" };

export default async function ClientsPage() {
  const ctx = await pageCtx();
  const [clients, industries] = await Promise.all([listClients(ctx), listIndustries(ctx)]);
  return (
    <>
      <PageHeader title="Clients" description="Each client keeps its own entity set, decision framework and projects. Industry libraries are shared; client modifications never change the master library." />
      <ClientsView clients={plain(clients)} industries={plain(industries)} />
    </>
  );
}
