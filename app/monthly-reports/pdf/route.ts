import { renderToBuffer } from "@react-pdf/renderer";
import { currentUser } from "@/lib/auth";
import { getClient, isMyClient, onlyMine } from "@/lib/agency";
import { currentProfile } from "@/lib/users";
import { loadMonth, monthName } from "@/lib/monthly-report";
import { monthlyReportDoc } from "@/lib/pdf/monthly";

// Download a client's monthly report: every section made for that month, in one PDF.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  if (!(await currentUser())) return new Response("Sign in first.", { status: 401 });
  const q = new URL(req.url).searchParams;
  const me = await currentProfile();
  if (me && onlyMine(me)) { // account managers: only their own clients' reports
    const c = await getClient(q.get("client") ?? "").catch(() => null);
    if (!c || !isMyClient(me, c)) return new Response("You can only open your own clients' reports.", { status: 403 });
  }
  try {
    const { client, sections, edits } = await loadMonth(q.get("client") ?? "", q.get("month") ?? "");
    const buffer = await renderToBuffer(monthlyReportDoc(q.get("month")!, client, sections, edits));
    const file = `Monthly Report - ${client} - ${monthName(q.get("month")!)}.pdf`.replace(/[^\w .-]/g, "");
    return new Response(new Uint8Array(buffer), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${file}"`, "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    return new Response(`Couldn't create the PDF: ${(e as Error).message}`, { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}
