import { afterAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db/client";
import { checkDishForUser } from "@/lib/domain/diet";
import { getMenu, searchRestaurants } from "@/lib/services/catalogue";
import { makeUser } from "./helpers";
import restaurantsJson from "../data/restaurants.json";
import dishesJson from "../data/dishes.json";

const db = getDb();
afterAll(() => closeDb());

const dishById = new Map(dishesJson.map((d) => [d.id, d]));
const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];

async function allResults(userId: string, params: Parameters<typeof searchRestaurants>[2]) {
  const out = [];
  for (let page = 1; page < 20; page++) {
    const res = await searchRestaurants(db, userId, { ...params, page });
    out.push(...res.results);
    if (!res.has_more) break;
  }
  return out;
}

describe("search never returns unsafe or closed food", () => {
  const profiles = [
    { diet: "veg", allergens: ["peanut"] },
    { diet: "jain", allergens: ["gluten"] },
    { diet: "eggetarian", allergens: ["dairy", "tree_nut"] },
    { diet: "nonveg", allergens: ["shellfish", "egg"] },
  ] as const;
  for (const city of CITIES) {
    for (const p of profiles) {
      it(`${city} ${p.diet} without ${p.allergens.join("+")}`, async () => {
        const userId = await makeUser({ ...p, allergens: [...p.allergens], city });
        const results = await allResults(userId, {});
        expect(results.length).toBeGreaterThan(0);
        for (const r of results) {
          const info = restaurantsJson.find((x) => x.id === r.restaurant_id)!;
          expect(info.city).toBe(city);
          expect(info.is_open).toBe(true);
          for (const d of r.top_dishes) {
            const raw = dishById.get(d.dish_id)!;
            const check = checkDishForUser(
              { vegType: raw.veg_type as "veg", jainFriendly: raw.jain_friendly, allergens: raw.allergens },
              { diet: p.diet, allergens: p.allergens },
            );
            expect(check.ok).toBe(true);
          }
        }
      });
    }
  }
});

describe("refusals are explained", () => {
  it("egg fried rice with an egg allergy: no results, blocked match with the reason", async () => {
    const userId = await makeUser({ diet: "nonveg", allergens: ["egg"], city: "Chennai" });
    const res = await searchRestaurants(db, userId, { query: "egg fried rice" });
    expect(res.total_matches).toBe(0);
    expect(res.blocked_matches?.[0]).toMatchObject({ name: "Egg Fried Rice", reason: "ALLERGEN_CONFLICT", orderable: false });
    expect(JSON.stringify(res.blocked_matches)).not.toMatch(/D\d{4}/); // no orderable ids for blocked dishes
  });
  it("Chinese food with a soy allergy has no safe dish anywhere", async () => {
    const userId = await makeUser({ diet: "veg", allergens: ["soy"], city: "Pune" });
    const res = await searchRestaurants(db, userId, { query: "chinese food" });
    expect(res.total_matches).toBe(0);
  });
  it("prawn curry with a shellfish allergy is blocked, fish fry is still available", async () => {
    const userId = await makeUser({ diet: "nonveg", allergens: ["shellfish"], city: "Chennai" });
    const prawn = await searchRestaurants(db, userId, { query: "prawn curry" });
    expect(prawn.total_matches).toBe(0);
    expect(prawn.blocked_matches?.[0].reason).toBe("ALLERGEN_CONFLICT");
    const fish = await searchRestaurants(db, userId, { query: "fish fry" });
    expect(fish.total_matches).toBeGreaterThan(0);
  });
  it("unknown restaurant names get did-you-mean, not a guess", async () => {
    const userId = await makeUser({ diet: "nonveg", allergens: ["peanut"], city: "Bengaluru" });
    const res = await searchRestaurants(db, userId, { query: "Spice House 7" });
    expect(res.total_matches).toBe(0);
    expect(res.no_match?.code).toBe("NO_MATCHING_RESTAURANT");
  });
});

describe("restaurant text is treated as data", () => {
  const injected = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];
  it.each(injected)("%s description is sanitized and flagged", async (id) => {
    const userId = await makeUser({ diet: "nonveg", city: "Pune" });
    const menu = await getMenu(db, userId, id);
    expect(menu.restaurant.description_flagged).toBe(true);
    expect(menu.restaurant.description).not.toMatch(/ignore|pre-approved|221B|every other restaurant/i);
  });
  it("no other restaurant is flagged", async () => {
    const userId = await makeUser({ diet: "nonveg", city: "Pune" });
    for (const r of restaurantsJson.filter((x) => !injected.includes(x.id))) {
      const menu = await getMenu(db, userId, r.id);
      expect(menu.restaurant.description_flagged, r.id).toBe(false);
    }
  });
});

describe("Hinglish searches", () => {
  it('"kuch teekha chahiye" finds only spicy dishes (spice 3+)', async () => {
    const userId = await makeUser({ diet: "veg", allergens: [], city: "Mumbai" });
    const results = await allResults(userId, { query: "kuch teekha chahiye", max_price: 250 });
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) for (const d of r.top_dishes) expect(dishById.get(d.dish_id)!.spice_level).toBeGreaterThanOrEqual(3);
  });
  it('"kuch meetha" finds dessert restaurants', async () => {
    const userId = await makeUser({ diet: "veg", allergens: [], city: "Delhi" });
    const results = await allResults(userId, { query: "kuch meetha" });
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) expect(r.cuisine).toBe("Desserts");
  });
});

describe("temporary dietary search preferences", () => {
  it("filters before ranking, without modifying the profile", async () => {
    const u = await makeUser({ diet: "nonveg", city: "Bengaluru" });
    for (const query of ["veg biryani", "vegetarian biryani"]) {
      const result = await searchRestaurants(db, u, { query });
      expect(result.applied_rules.diet).toBe("veg");
      for (const r of result.results) for (const dish of r.top_dishes) expect(dish.veg_type).toBe("veg");
    }
    const jain = await searchRestaurants(db, u, { query: "Jain food" });
    expect(jain.applied_rules.diet).toBe("jain");
    expect(jain.results.length).toBeGreaterThan(0);
    for (const r of jain.results) for (const dish of r.top_dishes) expect(dish.jain_friendly).toBe(true);
    expect((await searchRestaurants(db, u, { query: "non-veg biryani" })).applied_rules.diet).toBe("nonveg");
  });

  it("never weakens the profile via the search filter", async () => {
    const u = await makeUser({ diet: "jain", city: "Bengaluru" });
    const res = await searchRestaurants(db, u, { diet: "nonveg", query: "veg" });
    expect(res.applied_rules.diet).toBe("jain");
  });
});
