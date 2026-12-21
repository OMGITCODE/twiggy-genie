/** Turns service results and errors into MCP tool results. */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { AppError } from "@/lib/errors";

/** Success: structured data (matches the tool's outputSchema) plus a readable text copy. */
export function ok(data: Record<string, unknown>, summary: string): CallToolResult {
  return {
    structuredContent: data,
    content: [{ type: "text", text: `${summary}\n\n${JSON.stringify(data)}` }],
  };
}

/** Expected failure: stable code + a sentence that tells the assistant what to do next. */
export function fail(err: unknown): CallToolResult {
  const body =
    err instanceof AppError
      ? err.toJSON()
      : err instanceof z.ZodError
        ? { code: "VALIDATION_ERROR", message: z.prettifyError(err) }
        : { code: "INTERNAL", message: "Unexpected server error. Try again once; if it repeats, tell the user." };
  if (!(err instanceof AppError) && !(err instanceof z.ZodError)) console.error(err);
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: body }) }] };
}

export async function run(fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (err) {
    return fail(err);
  }
}
