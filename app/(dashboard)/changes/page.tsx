import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { cleanDomain } from "@/lib/domain";
import ChangesReport from "../../reports/ChangesReport";
import { guarded } from "@/lib/access-guard";

export const dynamic = "force-dynamic";

async function ChangesPage({ searchParams }: { searchParams: Promise<{ domain?: string; run?: string; prev?: string }> }) {
  if (!(await currentUser())) redirect("/login");
  const p = await searchParams;
  const domain = cleanDomain(p.domain ?? "");
  if (!domain) redirect("/");
  return <ChangesReport domain={domain} params={p} />;
}

export default guarded("/changes", ChangesPage);
