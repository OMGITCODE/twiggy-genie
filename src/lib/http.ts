/** Small helpers so every API route answers errors in the same JSON shape. */
import { z } from "zod";
import { AppError } from "@/lib/errors";

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

export function errorResponse(err: unknown): Response {
  if (err instanceof AppError) return json({ error: err.toJSON() }, err.httpStatus);
  if (err instanceof z.ZodError) {
    return json({ error: { code: "VALIDATION_ERROR", message: z.prettifyError(err) } }, 400);
  }
  console.error(err);
  return json({ error: { code: "INTERNAL", message: "Something went wrong." } }, 500);
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new AppError("VALIDATION_ERROR", "Request body must be valid JSON.");
  }
}

export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
}
