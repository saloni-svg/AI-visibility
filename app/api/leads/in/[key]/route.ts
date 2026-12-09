import { ingestLead } from "@/lib/lead-intel";

// A client's lead address (Agency › Lead intelligence › Lead sources). Website forms (through the
// snippet), GoHighLevel workflows, Google Ads lead forms, call tracking and Zapier send leads here.
// Takes JSON, form posts and the snippet's text/plain JSON (which needs no CORS preflight).
export const dynamic = "force-dynamic";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export function GET() {
  return Response.json({ ok: true, message: "This is a RyzeIQ lead address. Send leads here with POST (JSON or a form)." }, { headers: CORS });
}

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const raw = await req.text();
  if (raw.length > 100_000) return Response.json({ ok: false, error: "Too large." }, { status: 413, headers: CORS });
  let body: Record<string, unknown> = {};
  const type = req.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/x-www-form-urlencoded")) body = Object.fromEntries(new URLSearchParams(raw));
    else if (type.includes("multipart/form-data")) {
      const form = await new Request(req.url, { method: "POST", headers: { "content-type": type }, body: raw }).formData();
      for (const [k, v] of form) if (typeof v === "string") body[k] = v;
    } else body = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return Response.json({ ok: false, error: "Send JSON or a form." }, { status: 400, headers: CORS });
  }
  if (Array.isArray(body)) body = (body[0] ?? {}) as Record<string, unknown>; // Zapier sometimes sends a list
  if (!body || typeof body !== "object") return Response.json({ ok: false, error: "Send JSON or a form." }, { status: 400, headers: CORS });
  const r = await ingestLead(key, body);
  if (r.status === 204) return new Response(null, { status: 204, headers: CORS });
  return Response.json(r.status < 300 ? { ok: true, message: r.message } : { ok: false, error: r.message }, { status: r.status, headers: CORS });
}
