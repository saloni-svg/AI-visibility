import { allowedRedirect, seal } from "@/lib/mcp/oauth";

// Dynamic client registration: Claude registers itself before the first sign-in. Only Claude's
// own return addresses (and local apps) are accepted. The client id is signed, not stored.
export const dynamic = "force-dynamic";

const fail = (description: string) => Response.json({ error: "invalid_client_metadata", error_description: description }, { status: 400 });

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const uris: unknown = body?.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || !uris.every((u) => typeof u === "string")) return fail("redirect_uris is required.");
  if (!uris.every(allowedRedirect)) return fail("Only Claude can connect to RyzeIQ.");
  const name = typeof body.client_name === "string" ? body.client_name.slice(0, 80) : "Claude";
  const client_id = seal("client", { redirect_uris: uris, name }, null);
  return Response.json({
    client_id,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: name,
    redirect_uris: uris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  }, { status: 201 });
}
