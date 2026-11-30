import { originOf } from "@/lib/mcp/oauth";

// Sign-in server details Claude reads before connecting, served by proxy.ts at
// /.well-known/oauth-authorization-server (and /.well-known/openid-configuration).
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const origin = originOf(req);
  const headers = { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" };
  return Response.json({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["ryzeiq"],
  }, { headers });
}
