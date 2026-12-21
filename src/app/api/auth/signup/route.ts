import { getDb } from "@/db/client";
import { startSession } from "@/lib/auth/session";
import { errorResponse, json, readJson } from "@/lib/http";
import { signUp, signupSchema } from "@/lib/services/users";

export async function POST(req: Request) {
  try {
    const input = signupSchema.parse(await readJson(req));
    const userId = await signUp(getDb(), input);
    await startSession(userId);
    return json({ ok: true }, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
