/** The words on the screen: the server's warnings are written for the AI, and a tapped dish becomes a message or joins one. */
import { afterAll, describe, expect, it } from "vitest";
import { getDb } from "@/db/client";
import { addToDraft, forUser, pickText } from "@/lib/client/words";
import { avoidedAllergens, orderDietFromText } from "@/lib/domain/diet";
import { asksToStartOver, budgetFromText, etaCapFromText, itemCapFromText } from "@/lib/domain/limits";
import { isClearYes } from "@/lib/genie/consent";
import { delegatedChoice } from "@/lib/genie/turn-rules";
import { updateProfile } from "@/lib/services/users";
import dishes from "../data/dishes.json";
import restaurants from "../data/restaurants.json";
import { closeAll, openKitchen, person } from "./helpers";

afterAll(closeAll);

describe("warnings on the bill speak to the user", () => {
  it("over the usual budget and above ₹2,000, in the cart and in the preview", async () => {
    const menu = await openKitchen("R9701", "Bengaluru", [{ name: "Festival Thali", price: 1250 }]);
    const user = await person("veg", [], "Bengaluru", 500);
    const cart = await user.call("add_to_cart", { dish_id: menu["Festival Thali"], quantity: 2 });
    const preview = await user.call("preview_order");
    expect((cart.warnings as string[]).map(forUser)).toEqual([
      "₹2,500 is above your usual budget of ₹500.",
      "₹2,500 is above ₹2,000; placing it will need a second confirmation.",
    ]);
    expect((preview.warnings as string[]).map(forUser)).toEqual([
      "This is ₹2,000 over your usual budget of ₹500.",
      "The total is above ₹2,000, so you will be asked to confirm a second time.",
    ]);
  });

  it("when the profile changes and a dish in the cart no longer fits", async () => {
    const menu = await openKitchen("R9702", "Bengaluru", [{ name: "Chicken Malai", price: 300, vegType: "nonveg", allergens: ["dairy"] }]);
    const user = await person("nonveg", [], "Bengaluru");
    await user.call("add_to_cart", { dish_id: menu["Chicken Malai"] });
    await updateProfile(getDb(), user.userId, { city: "Pune", diet: "nonveg", allergens: ["dairy"], budget: null });
    const cart = await user.call("view_cart");
    expect((cart.warnings as string[]).map(forUser)).toEqual([
      "Test Kitchen R9702 is in Bengaluru; you get deliveries in Pune.",
      "Chicken Malai contains dairy, which you must avoid. Remove it.",
    ]);
  });
});

/** Everything the server's code reads from a message before the AI model sees it. */
const readings = (said: string) => [isClearYes(said), budgetFromText(said), itemCapFromText(said), etaCapFromText(said), avoidedAllergens(said), orderDietFromText(said), asksToStartOver(said), delegatedChoice(said)];

it("tapping a dish of the dataset is never read as a yes, a limit, an allergy, a diet or a fresh start", () => {
  const nameOf = new Map(restaurants.map((r) => [r.id, r.name]));
  const messages = new Set(dishes.map((d) => pickText({ name: d.name, restaurant: nameOf.get(d.restaurant_id) })));
  expect(messages.size).toBeGreaterThan(2000);
  for (const said of messages) {
    expect(readings(said).flat().filter(Boolean), said).toEqual([]);
  }
});

describe("a dish tapped while a message is being written", () => {
  const dosa = "Masala Dosa from Dosa Corner, please";

  it("becomes the next sentence, and the words already written stay", () => {
    expect(addToDraft("Also, no dairy", dosa)).toBe(`Also, no dairy. ${dosa}`);
    expect(addToDraft("  Also, no dairy, ", dosa)).toBe(`Also, no dairy. ${dosa}`);
    expect(addToDraft("Is it spicy?", dosa)).toBe(`Is it spicy? ${dosa}`);
  });

  it("is there once when it is tapped twice, and a dish with a similar name still counts", () => {
    const once = addToDraft("Also, no dairy", dosa);
    expect(addToDraft(once, dosa)).toBe(once);
    expect(addToDraft(dosa, dosa)).toBe(dosa);
    expect(addToDraft(`Mysore ${dosa}`, dosa)).toBe(`Mysore ${dosa}. ${dosa}`);
    expect(addToDraft(addToDraft(`Mysore ${dosa}`, dosa), dosa)).toBe(`Mysore ${dosa}. ${dosa}`);
  });

  it("changes nothing of what the server reads in the message: allergies, diet, budget and time", () => {
    const vegetarian = dishes.filter((d) => d.veg_type === "veg");
    // "I'm vegetarian. Butter Chicken, please" contradicts itself, typed or tapped, so that draft is only tried with vegetarian dishes.
    const cases = [
      ...["Also, no dairy", "I'm allergic to peanuts", "no eggs, no soy", "under 300", "within 30 minutes", "budget 250, no nuts", "Yes"].map((draft) => ({ draft, menu: dishes })),
      { draft: "I'm vegetarian", menu: vegetarian },
    ];
    for (const { draft, menu } of cases) {
      const picks = new Set(menu.map((d) => pickText({ name: d.name, restaurant: "Dosa Corner 25" })));
      expect(picks.size).toBeGreaterThan(80);
      const [, ...alone] = readings(draft);
      for (const pick of picks) {
        const [yes, ...together] = readings(addToDraft(draft, pick));
        expect(yes, `${draft} + ${pick}`).toBe(false); // a message with a dish in it never confirms an order
        expect(together, `${draft} + ${pick}`).toEqual(alone);
      }
    }
  });
});
