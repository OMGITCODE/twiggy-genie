/**
 * Applies migrations, then loads the official dataset (data/*.json) with the
 * original ids, and creates the two shared test logins from the README.
 * Safe to run again: rows are upserted, never duplicated.
 *
 *   npm run db:setup
 */
import "dotenv/config";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { readFileSync } from "node:fs";
import path from "node:path";
import { closeDb, getDb, type DB } from "../src/db/client";
import { dishes, restaurants, users } from "../src/db/schema";
import { signUp, signupSchema, updateProfile } from "../src/lib/services/users";

type RawRestaurant = {
  id: string; name: string; city: string; cuisine: string; description: string;
  lat: number; lng: number; rating: number; open_hours: string; is_open: boolean; price_band: number;
};
type RawDish = {
  id: string; restaurant_id: string; name: string; veg_type: "veg" | "egg" | "nonveg"; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
};

const dataDir = path.join(__dirname, "..", "data");
const load = <T>(file: string): T => JSON.parse(readFileSync(path.join(dataDir, file), "utf8")) as T;

/** Shared by everyone who tries the app, and listed in the README. The password is public on purpose. */
export const TEST_LOGINS = [
  {
    name: "Asha",
    email: "veg@twiggy.test",
    password: "twiggy-test-2026",
    profile: { city: "Bengaluru", diet: "veg", allergens: ["peanut"], budget: 500 },
  },
  {
    name: "Kabir",
    email: "nonveg@twiggy.test",
    password: "twiggy-test-2026",
    profile: { city: "Hyderabad", diet: "nonveg", allergens: ["egg"] },
  },
];

/** Creates the test logins. If someone changed a profile, it goes back to the one above. */
async function seedTestLogins(db: DB): Promise<void> {
  for (const login of TEST_LOGINS) {
    const input = signupSchema.parse(login);
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email));
    if (existing) await updateProfile(db, existing.id, input.profile);
    else await signUp(db, input);
  }
}

export async function seed(): Promise<void> {
  const db = getDb();
  await migrate(db, { migrationsFolder: path.join(__dirname, "..", "drizzle") });

  const rs = load<RawRestaurant[]>("restaurants.json");
  const ds = load<RawDish[]>("dishes.json");
  const intents = load<unknown[]>("intents.json");

  // Checks from the plan: counts, foreign keys, value ranges.
  const restaurantIds = new Set(rs.map((r) => r.id));
  const problems: string[] = [];
  if (rs.length !== 120) problems.push(`expected 120 restaurants, got ${rs.length}`);
  if (ds.length !== 3000) problems.push(`expected 3000 dishes, got ${ds.length}`);
  if (intents.length !== 40) problems.push(`expected 40 intents, got ${intents.length}`);
  for (const d of ds) {
    if (!restaurantIds.has(d.restaurant_id)) problems.push(`${d.id} points to unknown restaurant ${d.restaurant_id}`);
    if (d.spice_level < 0 || d.spice_level > 5) problems.push(`${d.id} has spice level ${d.spice_level}`);
    if (d.price <= 0) problems.push(`${d.id} has price ${d.price}`);
  }
  if (problems.length) throw new Error("Dataset check failed:\n" + problems.join("\n"));

  await db
    .insert(restaurants)
    .values(rs.map((r) => ({
      id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: r.description,
      lat: r.lat, lng: r.lng, rating: r.rating, openHours: r.open_hours, isOpen: r.is_open, priceBand: r.price_band,
    })))
    .onConflictDoUpdate({
      target: restaurants.id,
      set: {
        name: sql`excluded.name`, city: sql`excluded.city`, cuisine: sql`excluded.cuisine`,
        description: sql`excluded.description`, lat: sql`excluded.lat`, lng: sql`excluded.lng`,
        rating: sql`excluded.rating`, openHours: sql`excluded.open_hours`, isOpen: sql`excluded.is_open`,
        priceBand: sql`excluded.price_band`,
      },
    });

  for (let i = 0; i < ds.length; i += 500) {
    await db
      .insert(dishes)
      .values(ds.slice(i, i + 500).map((d) => ({
        id: d.id, restaurantId: d.restaurant_id, name: d.name, vegType: d.veg_type, jainFriendly: d.jain_friendly,
        spiceLevel: d.spice_level, allergens: d.allergens, price: d.price, prepMinutes: d.prep_minutes, rating: d.rating,
      })))
      .onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`, name: sql`excluded.name`, vegType: sql`excluded.veg_type`,
          jainFriendly: sql`excluded.jain_friendly`, spiceLevel: sql`excluded.spice_level`,
          allergens: sql`excluded.allergens`, price: sql`excluded.price`, prepMinutes: sql`excluded.prep_minutes`,
          rating: sql`excluded.rating`,
        },
      });
  }

  // A pull request's preview build may share the live database, so it leaves the logins alone.
  if (process.env.VERCEL_ENV !== "preview") await seedTestLogins(db);

  const [{ r }] = (await db.execute(sql`select count(*)::int as r from restaurants`)).rows as { r: number }[];
  const [{ d }] = (await db.execute(sql`select count(*)::int as d from dishes`)).rows as { d: number }[];
  console.log(`Seeded ${r} restaurants and ${d} dishes. Dataset checks passed (40 intents present).`);
}

if (require.main === module) {
  seed()
    .then(() => closeDb())
    .catch(async (err) => {
      console.error(err);
      await closeDb();
      process.exit(1);
    });
}
