/**
 * A scripted Gemini for tests of the real /api/chat route: no key and no network, the test chooses every
 * reply. Use it with: vi.mock("@ai-sdk/google", () => import("./fake-gemini"));
 */
import { readUIMessageStream, type UIMessage, type UIMessageChunk } from "ai";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { getDb } from "@/db/client";
import { issueToken } from "@/lib/auth/tokens";

export type Part = { type: string; [k: string]: unknown };
type Reply = Part[] | number | (() => Promise<Part[]>);
/** The scripted replies, one per model call: stream parts, or an HTTP error status. `withoutTools`: the reply when tools are switched off. */
export const gemini = { replies: [] as Reply[], withoutTools: null as Part[] | null, asked: [] as string[], prompt: [] as { role: string; content: unknown }[] };

/** Stands in for the `google` of @ai-sdk/google. */
export const google = (id: string) =>
  new MockLanguageModelV4({
    modelId: id,
    doStream: async ({ prompt, toolChoice }) => {
      gemini.asked.push(id);
      gemini.prompt = prompt;
      const next = (toolChoice?.type === "none" && gemini.withoutTools) || (gemini.replies.shift() ?? 503);
      const reply = typeof next === "function" ? await next() : next;
      if (typeof reply === "number") throw Object.assign(new Error("The model is overloaded"), { statusCode: reply });
      return { stream: convertArrayToReadableStream([{ type: "stream-start", warnings: [] }, ...reply] as never) };
    },
  });

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
export const finish = (unified: string): Part => ({ type: "finish", finishReason: { unified, raw: undefined }, usage });
export const says = (text: string): Part[] => [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: text }, { type: "text-end", id: "t" }, finish("stop")];
let callCount = 0;
export const calls = (toolName: string, input: unknown): Part[] => [{ type: "tool-call", toolCallId: `call_${callCount++}`, toolName, input: JSON.stringify(input) }, finish("tool-calls")];
export const overloaded: Part = { type: "error", error: { message: "The model is overloaded", statusCode: 503 } };

/** Sends one message and returns the text, the error, the metadata and the whole message that reach the browser. */
export async function chat(userId: string, text: string, before: object[] = []) {
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = "test-key"; // never used: the model is a fake
  const { POST } = await import("@/app/api/chat/route"); // only now, because the route itself needs the fake above
  const token = await issueToken(getDb(), userId, "mcp", 60_000);
  const res = await POST(new Request("http://test/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ messages: [...before, { id: "last", role: "user", parts: [{ type: "text", text }] }] }),
  }));
  const lines = (await res.text()).split("\n").filter((l) => l.startsWith("data: {"));
  const chunks = lines.map((l) => JSON.parse(l.slice(6)) as { type: string; delta?: string; errorText?: string; messageMetadata?: object });
  let message: UIMessage | undefined;
  for await (const soFar of readUIMessageStream({ stream: convertArrayToReadableStream(chunks as UIMessageChunk[]) })) message = soFar;
  return {
    message,
    text: chunks.filter((c) => c.type === "text-delta").map((c) => c.delta).join(""),
    error: chunks.find((c) => c.type === "error")?.errorText,
    meta: Object.assign({}, ...chunks.map((c) => c.messageMetadata ?? {})) as { model?: string; skippedModels?: string[] },
  };
}

/** A whole conversation: every message goes out with everything before it, tool results included, like in the browser. */
export function conversation(userId: string) {
  const before: UIMessage[] = [];
  const turns: { user: string; assistant: string; tools: string[] }[] = [];
  return {
    turns,
    /** One message of the user, then what the model does: its tool calls and its reply. */
    async say(text: string, ...replies: Reply[]) {
      gemini.replies = replies;
      gemini.asked = [];
      const { text: reply, error, message } = await chat(userId, text, before);
      if (error) throw new Error(error);
      before.push({ id: `user${before.length}`, role: "user", parts: [{ type: "text", text }] }, message!);
      const thisTurn = gemini.prompt.slice(gemini.prompt.findLastIndex((m) => m.role === "user") + 1);
      const parts = thisTurn.flatMap((m) => m.content as { type: string; toolName: string }[]);
      turns.push({ user: text, assistant: reply, tools: [...new Set(parts.filter((p) => p.type === "tool-call").map((p) => p.toolName))] });
      return { reply, instructions: String(gemini.prompt[0].content), results: JSON.stringify(parts.filter((p) => p.type === "tool-result")) };
    },
  };
}
