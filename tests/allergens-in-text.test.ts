/**
 * Every allergen the user names is saved, however the sentence is built, and before a model runs.
 *
 * For other limits a mistake is worse than a miss (order-limits.test.ts). For an allergy it is the other way
 * round: one dish too few costs a question, one allergen too few can hurt somebody. Questions and
 * "I'm not allergic to…" still save nothing.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { avoidedAllergens } from "@/lib/domain/diet";
import { chat, gemini, says } from "./fake-gemini";
import { closeAll, openKitchen, person } from "./helpers";

vi.mock("@ai-sdk/google", () => import("./fake-gemini"));
afterAll(closeAll);

const SAVED: Record<string, string[]> = {
  "dairy, peanut": [
    // from the review
    "I'm allergic to both peanuts and dairy", "I am allergic to peanuts and to dairy", "I'm allergic to peanuts and also to dairy", "Peanut and dairy free",
    // one list, many ways to join it
    "I'm allergic to peanuts as well as dairy", "I'm allergic to peanuts plus dairy", "Don't add any peanuts or any dairy", "I'm not only allergic to peanuts but also dairy", "allergic to: peanuts, dairy",
    "My allergies include peanuts and dairy", "I'm allergic to foods with peanuts or dairy", "I'm allergic to kiwi, peanuts and dairy", "no onions, peanuts or dairy", "We're allergic to peanuts and dairy",
    "I'm allergic to peanuts. Also dairy.", "No peanuts whatsoever or dairy", "Please make sure that it doesn't contain peanuts or dairy", "Don't forget I'm allergic to peanuts and dairy",
    // the list stands before the word
    "peanut & dairy allergy", "peanut/dairy free", "peanut-free and dairy-free", "both peanut and dairy free please", "I have a peanut and a dairy allergy", "mujhe peanuts aur dairy se allergy hai",
    // chat spelling
    "im allergic 2 peanuts n dairy", "peanuts and dairy are not allowed",
  ],
  "dairy, egg": ["avoid both egg and dairy", "I can't eat either eggs or milk", "My son is allergic to eggs and my wife to dairy", "No eggs or dairy whatsoever", "absolutely nothing with dairy or eggs", "Something dairy and egg free under 300", "Intolerant to dairy and eggs"],
  "egg, peanut": ["allergic to peanuts, and to eggs", "No peanuts at all, or eggs", "No peanuts, egg allergy", "allergic to peanuts and eggs but not dairy"],
  peanut: [
    "No peanuts whatsoever", "Strictly no peanuts even traces", "No peanuts due to allergy", // from the review
    "No peanuts at all", "no peanuts ever", "absolutely no peanuts", "No peanuts as I have an allergy", "No peanuts, I'm allergic", "No traces of peanuts", "No peanut oil", "It must not contain peanuts", "my kid can't have peanuts whatsoever",
    "I'm severely allergic to even traces of peanuts", "I'm peanut allergic", "No, I'm allergic to peanuts", "I don't eat meat and I'm allergic to peanuts", "I'm allergic to ground nuts", "Dinner for 2, no peanuts whatsoever, total 500",
    "I'm allergic to peanuts, not dairy", "I'm allergic to peanuts, dairy is fine", "No peanuts, eggs ok", "I want to start over, don't add peanuts",
  ],
  "peanut, tree_nut": ["Please no nuts whatsoever", "no nuts of any kind", "nothing that contains nuts", "Please don't forget my nut allergy", "Anything I can eat with a nut allergy?"],
  dairy: ["I'm not allergic to peanuts but I am allergic to dairy", "I'm lactose intolerant", "non-dairy please", "curry with eggs and dairy free", "I can't digest milk"],
  egg: ["I don't eat eggs", "I don't eat eggs, under 300", "No onion, garlic or eggs", "Veg pizza without egg and with extra cheese", "I'm allergic to eggs, add a paneer tikka", "Eggless please"],
  "dairy, egg, peanut, tree_nut": ["nut-, dairy- and egg-free", "No milk, no eggs, no nuts"],
  gluten: ["I'm coeliac, what can I eat?", "I have a gluten intolerance"],
};
const NOTHING_SAVED = [
  "I'm not allergic to peanuts", "Does this contain peanuts?", // from the review
  "I'm not allergic to both peanuts and dairy", "I'm allergic to neither peanuts nor dairy", "None of us is allergic to peanuts", "I'm no longer allergic to peanuts", "no nut or egg allergy", "mujhe peanuts se allergy nahi hai",
  "I have no allergies, add peanuts", "Does it have both peanuts and dairy?", "Is it peanut and dairy free?", "Is there any peanut whatsoever in this?", "Am I allergic to nuts?", "Were the eggs fresh?",
  "Add extra peanuts", "With peanuts and eggs please", "No thanks, eggs please", "No meat, eggs ok", "no chicken, only eggs", "No onions, add eggs", "no onions but with eggs", "no milk shake", "I don't want egg fried rice", "2 egg biryani, no onion no garlic", "Don't skip the nuts",
];

describe("what the user can't or won't eat", () => {
  it.each(Object.entries(SAVED).flatMap(([allergens, texts]) => texts.map((text) => [text, allergens])))("%s -> %s", (text, allergens) =>
    expect(avoidedAllergens(text).sort().join(", ")).toBe(allergens));
  it.each(NOTHING_SAVED)("%s -> nothing", (text) => expect(avoidedAllergens(text)).toEqual([]));
});

describe("a profile without soy, and a message about peanuts and dairy", () => {
  const TEXT = "I'm allergic to both peanuts and dairy";
  const ALL = ["dairy", "peanut", "soy"];
  const blocked = (body: Record<string, unknown>) => [...(body.active_limits as { blocked_allergens: string[] }).blocked_allergens].sort();
  // Bengaluru, all vegetarian: one safe dish, one for each new allergen, and one for the profile's.
  const kitchen = openKitchen("R901", "Bengaluru", [
    { name: "Test Roti", price: 50 },
    { name: "Test Lassi", price: 60, allergens: ["dairy"] },
    { name: "Test Chikki", price: 70, allergens: ["peanut"] },
    { name: "Test Tofu", price: 80, allergens: ["soy"] },
  ]);

  it("the cart lists all three after the first message, though the model calls no tool", async () => {
    const { userId, call } = await person("veg", ["soy"]);
    gemini.replies = [says("Noted. What would you like?")];
    await chat(userId, TEXT);
    expect(blocked(await call("view_cart"))).toEqual(ALL);

    // Questions and "not allergic" take nothing away, neither from the profile nor from this order.
    for (const text of ["Does this contain peanuts?", "I'm not allergic to peanuts", "I'm not allergic to soy"]) {
      gemini.replies = [says("Your allergies stay as they are.")];
      await chat(userId, text);
      expect(blocked(await call("view_cart")), text).toEqual(ALL);
    }
  });

  it("search and menu hide such dishes, and explain the ones that are named", async () => {
    await kitchen;
    const { says: message, call } = await person("veg", ["soy"]);
    await message(TEXT);

    const found = await call("search_restaurants", { query: "Test Kitchen" });
    const dishes = (found.results as { top_dishes: { name: string }[] }[]).flatMap((r) => r.top_dishes.map((d) => d.name));
    expect(dishes).toEqual(["Test Roti"]);
    expect((await call("get_menu", { restaurant_id: "R901" })).dishes).toMatchObject([{ name: "Test Roti" }]);

    for (const [name, allergen] of [["Test Lassi", "dairy"], ["Test Chikki", "peanut"], ["Test Tofu", "soy"]]) {
      const reason = { name, orderable: false, reason: "ALLERGEN_CONFLICT", conflicting_allergens: [allergen] };
      const search = await call("search_restaurants", { query: name });
      expect(search).toMatchObject({ total_matches: 0, blocked_matches: [reason] });
      expect(await call("get_menu", { restaurant_id: "R901", query: name })).toMatchObject({ dishes: [], blocked_matches: [reason] });
    }
  });

  it("add, replace and reorder refuse them, and the cart stays as it was", async () => {
    const id = await kitchen;
    const { says: message, call } = await person("veg", ["soy"]);
    await call("add_to_cart", { dish_id: id["Test Lassi"] });
    const first = await call("preview_order");
    const { order_id } = await call("place_order", { confirmation_id: first.confirmation_id }); // before the allergy was mentioned

    await message(TEXT);
    for (const name of ["Test Lassi", "Test Chikki", "Test Tofu"]) expect((await call("add_to_cart", { dish_id: id[name] })).code, name).toBe("ALLERGEN_CONFLICT");
    expect((await call("reorder", { order_id })).code).toBe("ALLERGEN_CONFLICT");
    expect(await call("view_cart")).toMatchObject({ items: [] });

    await call("add_to_cart", { dish_id: id["Test Roti"] });
    expect((await call("replace_cart_item", { old_dish_id: id["Test Roti"], new_dish_id: id["Test Lassi"] })).code).toBe("ALLERGEN_CONFLICT");
    expect(await call("view_cart")).toMatchObject({ items: [{ name: "Test Roti" }] });
  });

  it("a dish that is already in the cart blocks the checkout until it is gone, and the old preview is dead", async () => {
    const id = await kitchen;
    const { says: message, call } = await person("veg", ["soy"]);
    await call("add_to_cart", { dish_id: id["Test Roti"] });
    await call("add_to_cart", { dish_id: id["Test Lassi"] });
    const old = await call("preview_order");

    await message(TEXT);
    expect((await call("place_order", { confirmation_id: old.confirmation_id })).code).toBe("CART_CHANGED");
    expect((await call("preview_order")).code).toBe("ALLERGEN_CONFLICT");

    await call("update_cart_item", { dish_id: id["Test Lassi"], quantity: 0 });
    const fresh = await call("preview_order");
    expect(fresh).toMatchObject({ code: "OK", total: 50 });
    expect((await call("place_order", { confirmation_id: old.confirmation_id })).code).not.toBe("OK");
    expect((await call("place_order", { confirmation_id: fresh.confirmation_id })).code).toBe("OK");
  });

  it("starting over drops the old order's limits and saves the new allergies", async () => {
    const id = await kitchen;
    const { says: message, call } = await person("veg", ["soy"]);
    await message("Under 300, no eggs");
    await call("add_to_cart", { dish_id: id["Test Roti"] });
    await message(`Start over. ${TEXT}`);
    const cart = await call("view_cart");
    expect(cart).toMatchObject({ items: [], active_limits: { max_total: null } });
    expect(blocked(cart)).toEqual(ALL);
  });
});
