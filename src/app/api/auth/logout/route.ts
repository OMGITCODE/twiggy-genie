import { endSession } from "@/lib/auth/session";
import { errorResponse, json } from "@/lib/http";

export async function POST() {
  try {
    await endSession();
    return json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
