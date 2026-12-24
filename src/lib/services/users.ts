/**
 * Accounts and profiles: sign up, log in, eval users, profile updates.
 */
import bcrypt from "bcryptjs";
import { and, count, eq, gt } from "drizzle-orm";
import { z } from "zod";
import type { DB, Queryable } from "@/db/client";
import { carts, orderConfirmations, profiles, users } from "@/db/schema";
import { DIETS, normalizeAllergens } from "@/lib/domain/diet";
import { canonicalCity, CITY_CENTRES } from "@/lib/domain/eta";
import { AppError } from "@/lib/errors";
import { newId } from "@/lib/ids";

const citySchema = z.string().transform((value, ctx) => {
  const city = canonicalCity(value);
  if (!city) {
    ctx.addIssue({ code: "custom", message: `Unknown city "${value}". Twiggy delivers in: ${Object.keys(CITY_CENTRES).join(", ")}` });
    return z.NEVER;
  }
  return city;
});

const allergensSchema = z.array(z.string().max(40)).max(20).default([]).transform((list, ctx) => {
  const { allergens, unknown } = normalizeAllergens(list);
  if (unknown.length) {
    ctx.addIssue({ code: "custom", message: `Unknown allergen(s): ${unknown.join(", ")}. Known: dairy, gluten, soy, peanut, tree_nut, egg, shellfish` });
    return z.NEVER;
  }
  return allergens;
});

export const profileInputSchema = z.object({
  city: citySchema,
  address: z.string().trim().min(1).max(200).optional(),
  diet: z.enum(DIETS),
  allergens: allergensSchema,
  budget: z.number().int().positive().max(100000).nullable().optional(),
});
export type ProfileInput = z.output<typeof profileInputSchema>;

/** Contract for POST /api/eval/token: {"diet", "allergens", "city", "budget"}. */
export const evalProfileSchema = profileInputSchema;

export const signupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.email().transform((e) => e.toLowerCase()),
  password: z.string().min(8).max(200),
  profile: profileInputSchema,
});

function profileRow(userId: string, p: ProfileInput) {
  const centre = CITY_CENTRES[p.city];
  return {
    userId,
    city: p.city,
    address: p.address ?? `${p.city} city centre`,
    // We don't geocode street addresses: delivery is calculated from the city centre.
    lat: centre.lat,
    lng: centre.lng,
    diet: p.diet,
    allergens: p.allergens,
    defaultBudget: p.budget ?? null,
  };
}

export async function signUp(db: DB, input: z.output<typeof signupSchema>): Promise<string> {
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email)).limit(1);
  if (existing.length) throw new AppError("EMAIL_TAKEN", "An account with this email already exists. Log in instead.", {}, 409);
  const passwordHash = await bcrypt.hash(input.password, 10);
  return db.transaction(async (tx) => {
    // Two tabs can pass the initial email check before either finishes hashing.
    const [user] = await tx.insert(users).values({ email: input.email, name: input.name, passwordHash })
      .onConflictDoNothing({ target: users.email }).returning({ id: users.id });
    if (!user) throw new AppError("EMAIL_TAKEN", "An account with this email already exists. Log in instead.", {}, 409);
    await tx.insert(profiles).values(profileRow(user.id, input.profile));
    return user.id;
  });
}

export async function verifyLogin(db: DB, email: string, password: string): Promise<string> {
  const [user] = await db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
  // Compare against a dummy hash when the user doesn't exist, so timing doesn't reveal which emails exist.
  const hash = user?.passwordHash ?? "$2b$10$wfxGbvCnnFcpL0WKtBd3QOWMmVW4RVAuV4qbckZi90h2rIk91gck2";
  const ok = await bcrypt.compare(password, hash);
  if (!user || !user.passwordHash || !ok) throw new AppError("INVALID_CREDENTIALS", "Wrong email or password.", {}, 401);
  return user.id;
}

export async function createEvalUser(db: DB, profile: ProfileInput, ip: string | null): Promise<string> {
  return db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({ email: `${newId("eval")}@eval.twiggy.local`, name: "Eval user", isEval: true, createdIp: ip })
      .returning({ id: users.id });
    await tx.insert(profiles).values(profileRow(user.id, profile));
    return user.id;
  });
}

/** Simple abuse protection for the public eval endpoint: N new eval users per IP per minute. */
export async function evalUsersCreatedRecently(db: DB, ip: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(users)
    .where(and(eq(users.isEval, true), eq(users.createdIp, ip), gt(users.createdAt, new Date(Date.now() - 60_000))));
  return row?.n ?? 0;
}

export async function getProfile(db: Queryable, userId: string) {
  const [row] = await db
    .select({
      name: users.name,
      email: users.email,
      city: profiles.city,
      address: profiles.address,
      lat: profiles.lat,
      lng: profiles.lng,
      diet: profiles.diet,
      allergens: profiles.allergens,
      defaultBudget: profiles.defaultBudget,
    })
    .from(profiles)
    .innerJoin(users, eq(users.id, profiles.userId))
    .where(eq(profiles.userId, userId))
    .limit(1);
  if (!row) throw new AppError("UNAUTHORIZED", "No profile found for this user.", {}, 401);
  return row;
}
export type UserProfile = Awaited<ReturnType<typeof getProfile>>;

/**
 * Only the logged-in website user can change their profile (never an MCP tool).
 *
 * If anything that a preview showed or relied on changes (address, city, diet,
 * allergies, budget), every open preview and ₹2,000 challenge of this user is
 * cancelled and the cart version goes up, so an old confirmation_id gets
 * CART_CHANGED and the user must see a fresh preview with the new details.
 * Lock order is the same as checkout (cart row first), so a profile edit and a
 * place_order can't interleave.
 */
export async function updateProfile(db: DB, userId: string, p: ProfileInput): Promise<{ invalidated_previews: number }> {
  const row = profileRow(userId, p);
  return db.transaction(async (tx) => {
    const [cart] = await tx.select().from(carts).where(eq(carts.userId, userId)).for("update");
    const [before] = await tx.select().from(profiles).where(eq(profiles.userId, userId)).for("update");
    await tx
      .update(profiles)
      .set({ ...row, updatedAt: new Date() })
      .where(eq(profiles.userId, userId));

    const relevantChange =
      !before ||
      before.address !== row.address ||
      before.city !== row.city ||
      before.diet !== row.diet ||
      before.defaultBudget !== row.defaultBudget ||
      [...before.allergens].sort().join() !== [...row.allergens].sort().join();
    if (!cart || !relevantChange) return { invalidated_previews: 0 };

    const cancelled = await tx
      .update(orderConfirmations)
      .set({ status: "superseded", challengeId: null, challengeExpiresAt: null })
      .where(and(eq(orderConfirmations.userId, userId), eq(orderConfirmations.status, "active")))
      .returning({ id: orderConfirmations.id });
    await tx.update(carts).set({ version: cart.version + 1, updatedAt: new Date() }).where(eq(carts.id, cart.id));
    return { invalidated_previews: cancelled.length };
  });
}
