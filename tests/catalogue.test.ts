import { afterAll, describe, expect, it } from "vitest";
import { getDb } from "@/db/client";
import { checkDishForUser, normalizeAllergens } from "@/lib/domain/diet";
import { getMenu, searchRestaurants } from "@/lib/services/catalogue";
import { closeAll, makeUser, person } from "./helpers";
import restaurantsJson from "../data/restaurants.json";
import dishesJson from "../data/dishes.json";

const db = getDb();
afterAll(closeAll);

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

describe("nothing fits: the answer names one dish to offer instead", () => {
  it("of the same kind if possible: a Chinese dish without egg instead of egg fried rice", async () => {
    const res = await searchRestaurants(db, await makeUser({ diet: "nonveg", allergens: ["egg"], city: "Bengaluru" }), { query: "egg fried rice" });
    expect(res.message).toMatch(/One dish that does fit every rule: .+ \(₹\d+, \d+ min, Chinese\) from .+\./);
    expect(res.message).not.toMatch(/\bD\d{4}\b/); // an offer, so there is no id to add it with
  });

  it("inside every limit, or else the closest one, and says that nothing else fits", async () => {
    const mumbai = await searchRestaurants(db, await makeUser({ diet: "veg", allergens: ["tree_nut"], city: "Mumbai" }), { query: "dessert", max_price: 150 });
    expect(mumbai.message).toContain("One dish that does fit every rule: Pani Puri (₹136, 26 min, Street Food) from Spice Point 50.");
    const hyderabad = await searchRestaurants(db, await makeUser({ diet: "veg", allergens: ["tree_nut"], city: "Hyderabad" }), { query: "dessert", max_price: 150 });
    expect(hyderabad.message).toContain("nothing fits, the closest is Idli Sambar from Chaat Darbar 34 (price ₹184 is over ₹150), and they can say \"increase my budget to ₹184\" to get it.");
  });

  it.each([
    ["under 150 total", "max_total"],
    ["no dish above 150", "max_item_price"],
    ["within 10 minutes", "max_eta_minutes"],
  ])("%s: it gives the words that allow the closest dish, and they work", async (limit, field) => {
    const { says, call } = await person("veg", ["tree_nut"], "Hyderabad");
    await says(limit);
    const words = String((await call("search_restaurants")).message).match(/they can say "(.+)"/)![1];
    const next = Number(words.match(/\d+/)![0]);
    expect((await call("set_cart_limits", { [field]: next, user_request: "okay" })).code).toBe("LIMIT_RAISE_NOT_ALLOWED");
    expect((await call("set_cart_limits", { [field]: next, user_request: words })).code).toBe("OK");
    expect((await call("search_restaurants")).total_matches).toBeGreaterThan(0);
  });

  it("near misses are the closest first, every dish once", async () => {
    const res = await searchRestaurants(db, await makeUser({ diet: "veg", allergens: ["tree_nut"], city: "Hyderabad" }), { max_price: 150 });
    const prices = res.near_misses!.map((d) => d.price);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(prices[0]).toBe(184);
    expect(new Set(res.near_misses!.map((d) => d.name.replace(/ \(.*/, ""))).size).toBe(3);
  });
});

describe("a filter the user never asked for", () => {
  const spicy = { query: "spicy", max_price: 300, max_eta_minutes: 30 };
  const vegetarian = () => makeUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });

  it.each([
    ["a cuisine without a match", { cuisine: "Biryani" }],
    ["a cuisine that doesn't exist", { cuisine: "Indian, Chinese" }],
    ["a diet used as a cuisine", { cuisine: "Vegetarian" }],
    ["a rating nobody has", { min_rating: 5 }],
    ["both", { cuisine: "Healthy", min_rating: 4 }],
  ])("%s: the search says that dishes fit without it", async (_, filter) => {
    const userId = await vegetarian();
    const { total_matches: fits } = await searchRestaurants(db, userId, spicy);
    expect(fits).toBeGreaterThan(0);
    const res = await searchRestaurants(db, userId, { ...spicy, ...filter });
    expect(res.results).toEqual([]); // the filter still counts
    expect(res.message).toContain(`${fits} restaurant(s) fit all the user's rules without it`);
  });

  it("doesn't make a dish on the menu look unknown", async () => {
    const res = await searchRestaurants(db, await vegetarian(), { query: "kadai paneer", cuisine: "Desserts" });
    expect(res.no_match).toBeUndefined();
    expect(res.message).toContain("without it");
  });

  it.each(["Jain snacks gluten free", "gluten free jain starters"])('"%s" finds the same as "jain food, gluten free" (eval case #23)', async (query) => {
    const userId = await makeUser({ diet: "veg", city: "Pune" });
    const asked = await searchRestaurants(db, userId, { query: "jain food, gluten free" });
    const res = await searchRestaurants(db, userId, { query });
    expect(asked.total_matches).toBeGreaterThan(0);
    expect(res.total_matches).toBe(asked.total_matches);
    expect(res.no_match).toBeUndefined();
  });

  it("is not blamed when nothing fits without it either", async () => {
    const res = await searchRestaurants(db, await vegetarian(), { ...spicy, max_price: 20, cuisine: "Biryani" });
    expect(res.total_matches).toBe(0);
    expect(res.message).not.toContain("without it");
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

describe("things to avoid in a search", () => {
  // Eval case #9: "Jain gluten free" looked for a dish with that name, found nothing, and Genie gave up.
  it.each(["Jain gluten free", "jain food, gluten-free", "jain food without gluten"])("“%s” finds Jain dishes without gluten", async (query) => {
    const res = await searchRestaurants(db, await makeUser({ diet: "veg", allergens: [], city: "Delhi" }), { query });
    expect(res.total_matches).toBeGreaterThan(0);
    expect(res.applied_rules).toMatchObject({ diet: "jain", blocked_allergens: ["gluten"] });
    for (const dish of res.results.flatMap((r) => r.top_dishes)) {
      expect(dish.jain_friendly).toBe(true);
      expect(dish.allergens).not.toContain("gluten");
    }
  });

  it.each([
    ["egg-free biryani", "biryani", "egg"],
    ["biryani without eggs", "biryani", "egg"],
    ["dessert, no nuts please", "dessert", "nuts"],
    ["tree nut free dessert", "dessert", "tree nuts"],
    ["curry, I'm allergic to milk", "curry", "dairy"],
  ])("“%s” is the same as a search for %s with that allergy in the profile", async (query, dish, allergen) => {
    const anyone = await makeUser({ diet: "nonveg", allergens: [], city: "Delhi" });
    const allergic = await makeUser({ diet: "nonveg", allergens: normalizeAllergens([allergen]).allergens, city: "Delhi" });
    const res = await searchRestaurants(db, anyone, { query });
    expect(res.total_matches).toBeGreaterThan(0);
    expect(res).toEqual(await searchRestaurants(db, allergic, { query: dish }));
  });

  it("a menu understands it too", async () => {
    const [anyone, allergic] = [await makeUser({ diet: "nonveg", allergens: [], city: "Delhi" }), await makeUser({ diet: "nonveg", allergens: ["gluten"], city: "Delhi" })];
    const [place] = (await searchRestaurants(db, anyone, { query: "gluten free" })).results;
    const menu = await getMenu(db, anyone, place.restaurant_id, { query: "gluten free" });
    expect(menu.dishes.length).toBeGreaterThan(0);
    expect(menu.dishes).toEqual((await getMenu(db, allergic, place.restaurant_id)).dishes);
  });

  it("doesn't promise what the data can't show", async () => {
    const res = await searchRestaurants(db, await makeUser({ diet: "nonveg", allergens: [], city: "Delhi" }), { query: "sugar free dessert" });
    expect(res.total_matches).toBe(0);
  });
});
