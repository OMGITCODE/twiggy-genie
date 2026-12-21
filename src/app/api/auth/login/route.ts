import { z } from "zod";
import { getDb } from "@/db/client";
import { startSession } from "@/lib/auth/session";
import { errorResponse, json, readJson } from "@/lib/http";
import { verifyLogin } from "@/lib/services/users";

const loginSchema = z.object({ email: z.string(), password: z.string() });

export async function POST(req: Request) {
  try {
    const { email, password } = loginSchema.parse(await readJson(req));
    const userId = await verifyLogin(getDb(), email, password);
    await startSession(userId);
    return json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
