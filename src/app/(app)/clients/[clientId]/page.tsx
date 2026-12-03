import { notFound } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { pageCtx, plain } from "@/server/page";
import { loadClient } from "@/server/access";
import { profiles, PROFILE_FIELDS } from "@/server/services/clients";
import { listIndustries, listLibraries } from "@/server/services/libraries";
import { listDisambiguation } from "@/server/services/prompts";
import { approvedEntities } from "@/server/services/common";
import { reconcile } from "@/server/services/entities";
import * as s from "@/db/schema";
import { ClientDetail } from "./client-detail";
import { AppError } from "@/server/errors";

export default async function ClientPage({ params, searchParams }: { params: Promise<{ clientId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { clientId } = await params;
  const { tab } = await searchParams;
  const ctx = await pageCtx();
  let client;
  try {
    client = await loadClient(ctx, clientId);
  } catch (e) {
    if (e instanceof AppError) notFound();
    throw e;
  }
  const [profs, industries, libs, docs, projects, dict, ents, rec] = await Promise.all([
    profiles(ctx, clientId),
    listIndustries(ctx),
    listLibraries(ctx),
    ctx.db.select().from(s.clientDocuments).where(eq(s.clientDocuments.clientId, clientId)).orderBy(desc(s.clientDocuments.createdAt)),
    ctx.db.select().from(s.projects).where(eq(s.projects.clientId, clientId)).orderBy(s.projects.name),
    listDisambiguation(ctx, clientId),
    approvedEntities(ctx.db, clientId),
    reconcile(ctx, clientId),
  ]);
  return (
    <ClientDetail
      initialTab={tab}
      client={plain(client)}
      profiles={plain(profs)}
      profileFields={PROFILE_FIELDS.map(([k, l]) => ({ key: k, label: l }))}
      industries={plain(industries)}
      libraries={plain(libs)}
      documents={plain(docs.map((d) => ({ ...d, textContent: d.textContent.slice(0, 400), chars: d.textContent.length })))}
      projects={plain(projects)}
      dictionary={plain(dict)}
      entities={plain(ents.map((e) => ({ id: e.id, code: e.code, name: e.name })))}
      reconcile={plain(rec)}
    />
  );
}
