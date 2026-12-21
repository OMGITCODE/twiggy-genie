/**
 * Remote MCP endpoint (Streamable HTTP) at /mcp.
 *
 * Stateless: every request builds a fresh server + transport, and all state
 * lives in Postgres. That fits serverless hosting, where requests can land on
 * different instances.
 *
 * Auth: "Authorization: Bearer <token>" with a token from POST /api/eval/token
 * or from the website (Profile -> Create MCP token).
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { getDb } from "@/db/client";
import { bearerFrom, resolveToken } from "@/lib/auth/tokens";
import { buildMcpServer } from "@/mcp/server";

export const maxDuration = 60;

function unauthorized(): Response {
  return Response.json(
    {
      jsonrpc: "2.0",
      error: { code: -32001, message: "Missing or invalid bearer token. Get one from POST /api/eval/token or the Twiggy website." },
      id: null,
    },
    { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="twiggy"' } },
  );
}

async function handle(req: Request): Promise<Response> {
  const db = getDb();
  const userId = await resolveToken(db, bearerFrom(req.headers.get("authorization")), "mcp");
  if (!userId) return unauthorized();

  const server = buildMcpServer(db, userId);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless
    enableJsonResponse: true, // plain JSON replies, no long-lived streams needed
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    // The response body is already built (JSON mode), so we can release the server.
    void server.close();
  }
}

export async function POST(req: Request) {
  return handle(req);
}

/** Stateless servers don't offer a standalone server-to-client stream. */
export async function GET() {
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}

export async function DELETE() {
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}
