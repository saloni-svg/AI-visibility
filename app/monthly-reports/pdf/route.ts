import { renderToBuffer } from "@react-pdf/renderer";
import { currentUser } from "@/lib/auth";
import { getReport, KIND_LABEL, monthName } from "@/lib/monthly-report";
import { monthlyReportDoc } from "@/lib/pdf/monthly";

// Download one saved monthly report as a PDF (signed-in users only).
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  if (!(await currentUser())) return new Response("Sign in first.", { status: 401 });
  const id = new URL(req.url).searchParams.get("id") ?? "";
  try {
    const r = await getReport(id);
    const client = r.agency_clients?.name ?? "Client";
    const buffer = await renderToBuffer(monthlyReportDoc(r.kind, r.data, client));
    const file = `${KIND_LABEL[r.kind]} Report - ${client} - ${monthName(r.month)}.pdf`.replace(/[^\w .-]/g, "");
    return new Response(new Uint8Array(buffer), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${file}"`, "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    return new Response(`Couldn't create the PDF: ${(e as Error).message}`, { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}
