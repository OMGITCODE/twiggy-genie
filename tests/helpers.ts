import { getDb } from "@/db/client";
import { createEvalUser, evalProfileSchema } from "@/lib/services/users";

/** Creates a fresh user the same way POST /api/eval/token does. */
export async function makeUser(profile: { diet: string; allergens?: string[]; city: string; budget?: number }) {
  return createEvalUser(getDb(), evalProfileSchema.parse(profile), "test");
}
