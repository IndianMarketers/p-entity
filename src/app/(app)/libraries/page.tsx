import { pageCtx, plain } from "@/server/page";
import { listIndustries, listLibraries } from "@/server/services/libraries";
import { PageHeader } from "@/components/ui";
import { LibrariesView } from "./libraries-view";

export const metadata = { title: "Industry Libraries" };

export default async function LibrariesPage() {
  const ctx = await pageCtx();
  const [industries, libraries] = await Promise.all([listIndustries(ctx), listLibraries(ctx)]);
  return (
    <>
      <PageHeader
        title="Industry libraries"
        description="Reusable, client-independent entity libraries. Published versions are immutable masters; edits happen in a new draft version. Industry configuration (journey stages, content genres) is data, not code."
      />
      <LibrariesView industries={plain(industries)} libraries={plain(libraries)} />
    </>
  );
}
