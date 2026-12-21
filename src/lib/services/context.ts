/**
 * Loads everything the rules need about the caller in one place:
 * their profile and the temporary limits stored on their cart.
 */
import { eq } from "drizzle-orm";
import type { Queryable } from "@/db/client";
import { carts } from "@/db/schema";
import { mergeAllergens, type Restrictions } from "@/lib/domain/diet";
import { getProfile, type UserProfile } from "./users";

export type CartLimits = { maxTotal: number | null; extraAllergens: string[]; maxEtaMinutes: number | null };

export type UserContext = {
  userId: string;
  profile: UserProfile;
  limits: CartLimits;
  /** Profile allergens + this cart's extra allergens. Can only grow, never shrink. */
  restrictions: Restrictions;
};

export async function loadUserContext(db: Queryable, userId: string): Promise<UserContext> {
  const profile = await getProfile(db, userId);
  const [cart] = await db
    .select({ maxTotal: carts.maxTotal, extraAllergens: carts.extraAllergens, maxEtaMinutes: carts.maxEtaMinutes })
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);
  const limits: CartLimits = cart ?? { maxTotal: null, extraAllergens: [], maxEtaMinutes: null };
  return {
    userId,
    profile,
    limits,
    restrictions: { diet: profile.diet, allergens: mergeAllergens(profile.allergens, limits.extraAllergens) },
  };
}

/** The lower of two optional caps (a request can tighten a limit, never loosen it). */
export function lowerOf(a: number | null | undefined, b: number | null | undefined): number | null {
  if (a == null) return b ?? null;
  if (b == null) return a;
  return Math.min(a, b);
}
