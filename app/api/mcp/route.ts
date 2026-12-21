import { writeLog } from "@/lib/activity";
import { open, originOf, type Access } from "@/lib/mcp/oauth";
import { TOOLS, toolList } from "@/lib/mcp/tools";
import { db } from "@/lib/supabase";

// The Claude connector (Model Context Protocol, Streamable HTTP, stateless). Claude connects to
// https://portal.digitalryze.com; proxy.ts sends its requests here, so this address never shows.
// Every request needs a token from the sign-in flow (app/oauth/authorize).

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS = "RyzeIQ: AI search visibility and SEO data for DigitalRYZE's clients. Start with list_brands to find a tracked domain. " +
  "get_visibility_overview = how ChatGPT, Gemini, Perplexity and Google AI Overview mention a brand; get_domain_overview = SEO data for any website; " +
  "research_keyword = one keyword; get_rankings = tracked Google ranks; get_seo_plan and list_content_drafts = the AI agents' work.";

type Rpc = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: any };
const result = (id: Rpc["id"], r: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result: r });
const error = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

// Who is calling: the RyzeIQ user the token was issued to, if they still exist.
async function caller(req: Request) {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  const access = open<Access>("access", token);
  if (!access) return null;
  const { data } = await db().from("profiles").select("id, email, role").eq("id", access.uid).maybeSingle();
  if (!data || data.role === "client") return null; // client logins can't use the Claude connector
  return data as { id: string; email: string; role: string };
}

function unauthorized(req: Request) {
  const origin = originOf(req);
  return new Response(JSON.stringify(error(null, -32001, "Sign in to RyzeIQ to use this connector.")), {
    status: 401,
    headers: {
      "Content-Type": "application/json",
      "WWW-Authenticate": `Bearer realm="RyzeIQ", error="invalid_token", resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
    },
  });
}

async function handle(msg: Rpc, user: { id: string; email: string }) {
  switch (msg.method) {
    case "initialize": {
      const asked = msg.params?.protocolVersion;
      return result(msg.id, {
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "RyzeIQ", title: "RyzeIQ", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return result(msg.id, {});
    case "tools/list":
      return result(msg.id, { tools: toolList() });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return error(msg.id, -32602, `Unknown tool: ${msg.params?.name}`);
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      const started = Date.now();
      try {
        const out = await tool.run(args);
        await writeLog(user, `claude_${tool.name}`, args, { duration: Date.now() - started, label: `Claude: ${tool.title}` });
        return result(msg.id, { content: [{ type: "text", text: JSON.stringify(out) }] });
      } catch (e) {
        const message = (e as Error).message || "Something went wrong.";
        await writeLog(user, `claude_${tool.name}`, args, { status: "error", error: message, duration: Date.now() - started, label: `Claude: ${tool.title}` });
        return result(msg.id, { content: [{ type: "text", text: message }], isError: true });
      }
    }
    default:
      return error(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function POST(req: Request) {
  const user = await caller(req);
  if (!user) return unauthorized(req);
  let body: Rpc | Rpc[];
  try {
    body = await req.json();
  } catch {
    return Response.json(error(null, -32700, "Parse error"), { status: 400 });
  }
  const list = Array.isArray(body) ? body : [body];
  const replies = [];
  for (const msg of list) {
    if (!msg || typeof msg.method !== "string") { replies.push(error(msg?.id, -32600, "Invalid request")); continue; }
    if (msg.id === undefined || msg.id === null) continue; // notifications need no reply
    replies.push(await handle(msg, user));
  }
  if (!replies.length) return new Response(null, { status: 202 });
  return Response.json(Array.isArray(body) ? replies : replies[0]);
}

// Stateless server: no server-to-client stream and no sessions to end.
export function GET() {
  return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
}
export const DELETE = GET;
