/**
 * Genie chat endpoint. Streams the reply, including tool calls, to the browser.
 * Auth: the website session cookie, or "Authorization: Bearer <MCP token>"
 * (used by the eval script so it runs exactly the same agent code).
 */
import { convertToModelMessages, createUIMessageStreamResponse, toUIMessageStream, type UIMessage } from "ai";
import { getDb } from "@/db/client";
import { currentUserId } from "@/lib/auth/session";
import { bearerFrom, resolveToken } from "@/lib/auth/tokens";
import { GENIE_MODEL, describeGenieError, startGenie } from "@/lib/genie/agent";
import { errorResponse, json, readJson } from "@/lib/http";

// A turn can take several model + tool steps; allow up to 5 minutes (Vercel fluid compute limit).
export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const db = getDb();
    const bearer = bearerFrom(req.headers.get("authorization"));
    const userId = bearer ? await resolveToken(db, bearer, "mcp") : await currentUserId();
    if (!userId) return json({ error: { code: "UNAUTHORIZED", message: "Please log in." } }, 401);
    if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
      return json({ error: { code: "NOT_CONFIGURED", message: "GOOGLE_GENERATIVE_AI_API_KEY is not set on the server." } }, 503);
    }

    const { messages } = (await readJson(req)) as { messages: UIMessage[] };
    const recent = messages.slice(-30); // keep the prompt bounded
    const lastUser = [...recent].reverse().find((m) => m.role === "user");
    const lastUserText = lastUser?.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ") ?? "";

    // Benchmarks only: an API client may ask for another one of OUR configured models first.
    const firstModel = bearer ? req.headers.get("x-genie-model") : null;
    const started = Date.now();
    // A reply that broke off can leave a tool call without a result; the model can't read those.
    const history = await convertToModelMessages(recent, { ignoreIncompleteToolCalls: true });
    const { result, used, turn } = await startGenie({ db, userId, messages: history, lastUserText, firstModel });
    return createUIMessageStreamResponse({
      stream: toUIMessageStream({
        stream: result.stream,
        onError: (err) => describeGenieError(err, turn.orderPlaced),
        messageMetadata: ({ part }) => {
          if (part.type === "start") return { model: GENIE_MODEL };
          if (part.type === "error") return { model: used.id, skippedModels: used.skipped }; // why it failed, for the evals
          if (part.type === "finish") {
            return {
              model: used.id,
              skippedModels: used.skipped, // e.g. "gemini-3.8-flash 429" when a busy model was skipped
              latencyMs: Date.now() - started,
              inputTokens: part.totalUsage.inputTokens,
              outputTokens: part.totalUsage.outputTokens,
            };
          }
        },
      }),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
