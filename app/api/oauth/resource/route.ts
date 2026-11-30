import { originOf } from "@/lib/mcp/oauth";

// Protected-resource details for the Claude connector, served at
// /.well-known/oauth-protected-resource (proxy.ts): the connector lives at the site's own address
// and RyzeIQ itself handles sign-in.
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const origin = originOf(req);
  return Response.json({
    resource: origin,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    resource_name: "RyzeIQ",
  }, { headers: { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" } });
}
