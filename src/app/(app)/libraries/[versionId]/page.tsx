import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { pageCtx, plain } from "@/server/page";
import { loadLibraryVersion, masterEntitiesWithDetail } from "@/server/services/libraries";
import * as s from "@/db/schema";
import { AppError } from "@/server/errors";
import { LibraryVersionView } from "./library-version-view";

export default async function LibraryVersionPage({ params }: { params: Promise<{ versionId: string }> }) {
  const { versionId } = await params;
  const ctx = await pageCtx();
  let lv;
  try {
    lv = await loadLibraryVersion(ctx, versionId);
  } catch (e) {
    if (e instanceof AppError) notFound();
    throw e;
  }
  const [entities, families, versions, industry] = await Promise.all([
    masterEntitiesWithDetail(ctx, versionId),
    ctx.db.select().from(s.entityFamilies).where(eq(s.entityFamilies.libraryVersionId, versionId)).orderBy(s.entityFamilies.sort),
    ctx.db.select().from(s.entityLibraryVersions).where(eq(s.entityLibraryVersions.libraryId, lv.library.id)),
    ctx.db.select().from(s.industries).where(eq(s.industries.id, lv.library.industryId)),
  ]);
  return <LibraryVersionView library={plain(lv.library)} version={plain(lv.version)} entities={plain(entities)} families={plain(families)} versions={plain(versions)} industry={plain(industry[0])} />;
}
