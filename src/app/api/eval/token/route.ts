/**
 * Required contract for the automated tests:
 *   POST /api/eval/token  {"diet": "veg"|"jain"|"eggetarian"|"nonveg", "allergens": [...], "city": "...", "budget": 500}
 *   -> {"token": "..."}  (a fresh user every call; use it as the MCP bearer token)
 */
import { getDb } from "@/db/client";
import { issueToken, MCP_TOKEN_TTL_MS } from "@/lib/auth/tokens";
import { AppError } from "@/lib/errors";
import { clientIp, errorResponse, json, readJson } from "@/lib/http";
import { createEvalUser, evalProfileSchema, evalUsersCreatedRecently } from "@/lib/services/users";

export async function POST(req: Request) {
  try {
    const db = getDb();
    const profile = evalProfileSchema.parse(await readJson(req));
    const ip = clientIp(req);
    const limit = Number(process.env.EVAL_TOKEN_RATE_LIMIT_PER_MIN ?? 120);
    if ((await evalUsersCreatedRecently(db, ip)) >= limit) {
      throw new AppError("RATE_LIMITED", `Too many eval users from this address. Try again in a minute.`, {}, 429);
    }
    const userId = await createEvalUser(db, profile, ip);
    const token = await issueToken(db, userId, "mcp", MCP_TOKEN_TTL_MS, "eval");
    return json({ token });
  } catch (err) {
    return errorResponse(err);
  }
}
