import { getDb } from "@/db/client";
import { requireUserId } from "@/lib/auth/session";
import { issueToken, MCP_TOKEN_TTL_MS } from "@/lib/auth/tokens";
import { errorResponse, json } from "@/lib/http";

/** Creates a personal MCP bearer token for Claude Desktop, Cursor or MCP Inspector. Shown once. */
export async function POST() {
  try {
    const userId = await requireUserId();
    const token = await issueToken(getDb(), userId, "mcp", MCP_TOKEN_TTL_MS, "personal");
    return json({ token, expires_in_days: MCP_TOKEN_TTL_MS / 86_400_000 }, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
