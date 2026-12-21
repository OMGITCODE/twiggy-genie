import { getDb } from "@/db/client";
import { requireUserId } from "@/lib/auth/session";
import { errorResponse, json, readJson } from "@/lib/http";
import { getProfile, profileInputSchema, updateProfile } from "@/lib/services/users";

export async function GET() {
  try {
    const userId = await requireUserId();
    return json(await getProfile(getDb(), userId));
  } catch (err) {
    return errorResponse(err);
  }
}

/** Profile changes (diet, allergens, budget, city) only happen here, from the logged-in website. */
export async function PUT(req: Request) {
  try {
    const userId = await requireUserId();
    const input = profileInputSchema.parse(await readJson(req));
    await updateProfile(getDb(), userId, input);
    return json(await getProfile(getDb(), userId));
  } catch (err) {
    return errorResponse(err);
  }
}
