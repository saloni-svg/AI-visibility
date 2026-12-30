import { ingestOrder } from "@/lib/lead-orders";

// A client's order address (Agency › Lead intelligence › Sources › Online store). Shopify and
// WooCommerce order webhooks post here as they are; any other store through Zapier / Make.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ ok: true, message: "This is a RyzeIQ order address. Send orders here with POST (Shopify / WooCommerce webhook, or JSON)." });
}

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const raw = await req.text();
  if (raw.length > 1_000_000) return Response.json({ ok: false, error: "Too large." }, { status: 413 });
  let body: Record<string, unknown> = {};
  try {
    body = (req.headers.get("content-type") ?? "").includes("application/x-www-form-urlencoded") ? Object.fromEntries(new URLSearchParams(raw)) : raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return Response.json({ ok: false, error: "Send JSON or a form." }, { status: 400 });
  }
  if (Array.isArray(body)) body = (body[0] ?? {}) as Record<string, unknown>;
  if (!body || typeof body !== "object") return Response.json({ ok: false, error: "Send JSON or a form." }, { status: 400 });
  const r = await ingestOrder(key, body, req.headers);
  return Response.json(r.status < 300 ? { ok: true, message: r.message } : { ok: false, error: r.message }, { status: r.status });
}
