/**
 * Limits for one order, read from the user's own words: a diet, a price per dish, a delivery
 * time, things to avoid, and "start over". Saving a limit by mistake is worse than missing one:
 * a mistake refuses dishes the user asked for, while a missed limit can still be saved by
 * Genie's model or by any MCP client. So only clear wording counts. An allergy is the exception,
 * because missing one can hurt somebody: see allergens-in-text.test.ts.
 */
import { afterAll, describe, expect, it } from "vitest";
import { avoidedAllergens, dietNeeded, orderDietFromText, requestedDiet } from "@/lib/domain/diet";
import { asksToRaiseBudget, asksToRaiseItemCap, asksToRelaxEta, asksToStartOver, budgetFromText, etaCapFromText, itemCapFromText } from "@/lib/domain/limits";
import { searchCaps } from "@/lib/genie/agent";
import { closeAll, person } from "./helpers";
import dishesJson from "../data/dishes.json";
import restaurantsJson from "../data/restaurants.json";

afterAll(closeAll);

const open = new Set(restaurantsJson.filter((r) => r.is_open && r.city === "Bengaluru").map((r) => r.id));
const menu = dishesJson.filter((d) => open.has(d.restaurant_id));
const chicken = menu.find((d) => /chicken/i.test(d.name) && d.price < 400)!;
const vegDish = (min: number, max: number) => menu.find((d) => d.veg_type === "veg" && d.price > min && d.price <= max)!;
const withAllergen = (allergen: string) => menu.find((d) => d.allergens.includes(allergen))!;

describe("a price per dish", () => {
  it.each([
    ["₹200 each, total 500", 200, 500],
    ["each dish under 200, total 500", 200, 500],
    ["every dish under 200", 200, null],
    ["per-dish limit 200, total under 500", 200, 500],
    ["My budget is 200 each", 200, null],
    ["max 200 per plate", 200, null],
    ["two samosas under 40 each", 40, null],
    // "2 each" is how many. It says nothing about money, and it must not hide a total next to it.
    ["Add 2 each of naan and roti", undefined, null],
    ["Add 2 each of naan and roti, total budget ₹350", undefined, 350],
    ["Total budget ₹350, two each of naan and roti", undefined, 350],
    ["2 each of naan and roti under 350", undefined, 350],
    ["Add 2 each of naan and roti, ₹350 total budget", undefined, 350],
    ["2 each of naan and roti. ₹350/- is my limit", undefined, 350],
    ["2 each of naan and roti, budget - 350", undefined, 350],
    ["2 each, and my budget for the whole order is 350", undefined, 350],
    ["3 pizzas under ₹600 total", undefined, 600],
    ["A pizza for each of us, total budget ₹600", undefined, 600],
    ["₹200 each, total budget ₹350", 200, 350],
    ["₹200 each, total 500. Will it arrive in 20 minutes?", 200, 500],
    ["₹200 each, don't add peanuts", 200, null],
    ["Keep it under 300, each dish", 300, null],
  ] as const)("is read from: %s", (text, each, total) => {
    expect(itemCapFromText(text)).toBe(each);
    expect(budgetFromText(text)).toEqual(total === null ? null : { kind: "cap", amount: total });
  });

  it.each(["Add 2 each of naan and roti", "2 each please", "100 each of naan and roti", "Is the naan 60 each?", "The dosas are 150 each", "What if I pay 200 each?", "Remove the 200 each limit"])(
    "is not read from: %s", (text) => expect(itemCapFromText(text)).toBeUndefined());

  it("goes up or away only when the user's own words ask for it", async () => {
    expect(asksToRaiseItemCap("make it 250 each", 250)).toBe(true);
    expect(asksToRaiseItemCap("increase the per dish limit to 250", 250)).toBe(true);
    expect(asksToRaiseItemCap("make it 250 each", 400)).toBe(false);
    for (const t of ["remove the per dish limit", "remove the price limit per dish"]) expect(asksToRaiseItemCap(t, null), t).toBe(true);
    for (const t of ["anything is fine", "remove my budget", "don't make it 250 each", undefined]) {
      expect(asksToRaiseItemCap(t, 250), t).toBe(false);
      expect(asksToRaiseItemCap(t, null), t).toBe(false);
    }

    const { says, limits, call } = await person();
    await says("₹150 each");
    const raise = { max_item_price: 250 };
    expect((await call("set_cart_limits", raise)).code).toBe("LIMIT_RAISE_NOT_ALLOWED");
    expect((await call("set_cart_limits", { ...raise, user_request: "anything is fine" })).code).toBe("LIMIT_RAISE_NOT_ALLOWED");
    await says("two dishes under 250 each"); // not a request to change it
    expect(await limits()).toMatchObject({ max_item_price: 150 });
    await says("make it 250 each");
    expect(await limits()).toMatchObject({ max_item_price: 250, max_total: null });
    expect((await call("add_to_cart", { dish_id: vegDish(200, 250).id })).code).toBe("OK");
    expect((await call("set_cart_limits", { max_item_price: null, user_request: "remove the per dish limit" })).code).toBe("OK");
    expect(await limits()).toMatchObject({ max_item_price: null });
  });

  it("never becomes a cap on the whole order", async () => {
    for (const t of ["Dinner for three, no item above ₹200", "every dish under 200", "₹200 each"]) expect(searchCaps({ max_price: 200 }, t).max_total, t).toBeUndefined();
    const { says, call } = await person();
    await says("₹150 each");
    expect((await call("search_restaurants", { max_price: 150 })).message).not.toContain("max_total");
  });
});

describe("the total", () => {
  it.each(["Why is the total 450?", "total 450?", "I need 30 total", "The total is 450", "So 2 naan is 120 total"])("is not a spending cap in: %s", (text) => expect(budgetFromText(text)).toBeNull());

  it("a question about it doesn't cancel the preview the user is looking at", async () => {
    const { says, call } = await person();
    await call("add_to_cart", { dish_id: vegDish(200, 400).id });
    const preview = await call("preview_order");
    await says(`Why is the total ${preview.total}?`);
    expect((await call("place_order", { confirmation_id: preview.confirmation_id })).code).toBe("OK");
  });

  it.each(["Increase my budget to 500 total", "Raise my budget to 500 overall"])("can still be raised with: %s", async (text) => {
    expect(asksToRaiseBudget(text, 500)).toBe(true);
    const { says, limits } = await person();
    await says("under 300");
    await says(text);
    expect(await limits()).toMatchObject({ max_total: 500 });
  });
});

describe("a quantity next to a total budget", () => {
  const snacks = menu.filter((d) => d.price === 92 && d.veg_type === "veg" && d.restaurant_id === "R109"); // ₹92 each: 2 + 1 fit in ₹350, 2 + 2 don't

  it("saves the total, and every later change and the checkout keep to it", async () => {
    const { says, call, saved } = await person();
    const [a, b] = snacks.map((d) => d.id);
    await says("Add 2 each of bhel puri and pani puri, total budget ₹350");
    expect(await saved()).toMatchObject({ maxTotal: 350, maxItemPrice: null });

    expect((await call("add_to_cart", { dish_id: a, quantity: 2 })).code).toBe("OK");
    expect((await call("add_to_cart", { dish_id: b, quantity: 2 })).code).toBe("BUDGET_EXCEEDED"); // ₹368
    expect((await call("add_to_cart", { dish_id: b, quantity: 1 })).code).toBe("OK"); // ₹276
    expect((await call("update_cart_item", { dish_id: b, quantity: 2 })).code).toBe("BUDGET_EXCEEDED");
    const preview = await call("preview_order");
    expect(preview).toMatchObject({ code: "OK", total: 276, active_limits: { max_total: 350, max_item_price: null } });

    await says("Keep 2 each of the first one, but the total budget is ₹250");
    expect(await saved()).toMatchObject({ maxTotal: 250, maxItemPrice: null });
    expect((await call("place_order", { confirmation_id: preview.confirmation_id })).code).toBe("CART_CHANGED");
    expect((await call("preview_order")).code).toBe("BUDGET_EXCEEDED");
  });
});

describe("a diet for the whole order", () => {
  it.each([
    ["Only veg today", "veg"],
    ["We are vegetarian", "veg"],
    ["Everything should be veg please", "veg"],
    ["A vegetarian dinner without dairy under 350", "veg"],
    ["Jain food, gluten free", "jain"],
    ["sirf veg khana", "veg"],
    ["We are all vegetarians", "veg"],
    ["Only veg because it's Tuesday, no peanuts, eggs or milk", "veg"],
    ["No chicken, mutton or fish, only veg", "veg"],
  ] as const)("is read from: %s", (text, diet) => expect(orderDietFromText(text)).toBe(diet));

  it.each(["Add a veg biryani and a chicken biryani", "I don't want veg, give me chicken", "Is this Jain?", "Is this veg food?", "Anything veg on this menu?", "One veg thali and one mutton curry",
    "Order me a veg pizza", "Make the burger veg", "Only one veg burger", "A veg meal and egg fried rice", "Not only veg"])("is not read from: %s", (text) => expect(orderDietFromText(text)).toBeUndefined());

  // From the last review: the user's own diet counts inside a question too, like an allergy does (allergens-in-text.test.ts).
  it.each([
    ["Is this okay given that I'm vegetarian?", "veg"],
    ["Is this suitable for me given my Jain diet?", "jain"],
    ["Is this safe for me given that I'm Jain?", "jain"],
    ["Is this ok for my vegetarian diet?", "veg"],
    ["Is this fine since we only eat veg food?", "veg"],
    ["Is this okay for me as a vegetarian?", "veg"],
    ["Is this ok, given that I follow a strict Jain diet?", "jain"],
    ["Is this okay for us, we are a Jain family?", "jain"],
    ["Does this suit my eggetarian diet?", "eggetarian"],
    ["Is the chicken biryani okay if I'm vegetarian?", "veg"],
    ["I follow a Jain diet", "jain"], // the same words without a question
    ["My diet is vegetarian", "veg"],
  ] as const)("is read from the user's own diet: %s", (text, diet) => {
    expect(orderDietFromText(text)).toBe(diet);
    expect(dietNeeded(text)).toBeUndefined();
  });

  it.each(["Is this suitable for vegetarians?", "Is this for my vegetarian friend?", "My friend follows a Jain diet", "Am I vegetarian?", "Is my order only veg?", "Who said I'm vegetarian?", "Why do you think I'm vegetarian?",
    "Is this ok if I'm not vegetarian?", "Is this ok given that I'm non-vegetarian?", "Should I eat only veg today?"])("is not read from: %s", (text) => expect(orderDietFromText(text)).toBeUndefined());

  it.each([["Is this okay given that I'm vegetarian?", "veg"], ["Is this suitable for me given my Jain diet?", "jain"]])("%s: chicken is refused, until the user asks for it", async (text, diet) => {
    const { says, call, saved, limits } = await person();
    expect(await limits()).toMatchObject({ diet: "nonveg" });
    await says(text);
    expect(await saved()).toMatchObject({ orderDiet: diet });
    expect((await call("add_to_cart", { dish_id: chicken.id })).code).toBe("DIET_CONFLICT");
    await says("Add a chicken biryani for my friend");
    expect((await call("add_to_cart", { dish_id: chicken.id })).code).toBe("OK");
  });

  it("a mixed order keeps its chicken", async () => {
    const { says, call, limits } = await person();
    for (const t of ["Add a veg biryani and a chicken biryani", "Is this Jain?", "I don't want veg, give me chicken"]) await says(t);
    expect(await limits()).toMatchObject({ diet: "nonveg" });
    expect((await call("add_to_cart", { dish_id: chicken.id })).code).toBe("OK");
  });

  it("stays until the user names something else, and never touches the profile's diet", async () => {
    const guest = await person();
    await guest.says("Only veg today");
    expect((await guest.call("add_to_cart", { dish_id: chicken.id })).code).toBe("DIET_CONFLICT");
    for (const t of ["Suggest something else", "Is there chicken in this?", "No chicken please"]) await guest.says(t);
    expect(await guest.limits()).toMatchObject({ diet: "veg" });
    expect((await guest.call("set_cart_limits", { diet: "nonveg" })).code).toBe("LIMIT_RAISE_NOT_ALLOWED");
    await guest.says("Add a chicken dish for my friend");
    expect((await guest.call("add_to_cart", { dish_id: chicken.id })).code).toBe("OK");

    const vegetarian = await person("veg");
    await vegetarian.says("Only Jain food today");
    await vegetarian.says("Add a chicken dish for my friend");
    expect((await vegetarian.limits()).diet).not.toBe("nonveg");
    expect((await vegetarian.call("add_to_cart", { dish_id: chicken.id })).code).toBe("DIET_CONFLICT");
  });

  // A dish that is only talked about is not a wish for it.
  it.each(["Does this contain chicken?", "Can you check if this contains chicken?", "Tell me if there's egg in it", "What are the ingredients of the chicken biryani?", "Do you have chicken biryani?",
    "Don't add chicken", "Do not include any chicken please", "Remove the chicken biryani", "No onion, garlic or egg please", "This has chicken and egg in it", "I'm allergic to chicken", "My friend had fish yesterday", "No nuts/eggs", "No onions (or eggs)",
    "Don't remove the veg restriction", "Why did you remove the veg restriction?", "Remove the veg biryani", "Can I add chicken later?"])(
    "\"only veg today\" stays after: %s", async (text) => {
      expect(dietNeeded(text)).toBeUndefined();
      const { says, call, saved } = await person();
      await says("Only veg today");
      await call("add_to_cart", { dish_id: vegDish(0, 200).id });
      const before = await call("view_cart");
      await says(text);
      expect(await saved()).toMatchObject({ orderDiet: "veg" });
      expect((await call("view_cart")).items).toEqual(before.items);
      expect((await call("set_cart_limits", { diet: "nonveg", user_request: text })).code).toBe("LIMIT_RAISE_NOT_ALLOWED");
      expect((await call("add_to_cart", { dish_id: chicken.id })).code).toBe("DIET_CONFLICT");
    });

  it("an ingredient question changes nothing, not even the cart version, so a shown preview stays valid", async () => {
    const { says, call } = await person();
    await says("Only veg today");
    await call("add_to_cart", { dish_id: vegDish(0, 200).id });
    const preview = await call("preview_order");
    await says("Can you check if this contains chicken?");
    expect((await call("place_order", { confirmation_id: preview.confirmation_id })).code).toBe("OK");
  });

  it.each(["Add a chicken biryani too", "Can you add some chicken for my friend?", "My friend wants fish", "2 butter chicken", "Non-veg is fine today", "I'm okay with chicken", "Is this veg? Add a chicken biryani please",
    "Remove the veg restriction", "Can you remove the vegetarian limit please?", "Forget the veg only rule, I want fish"])(
    "is relaxed by a clear request: %s", async (text) => {
      const { says, call, saved } = await person();
      await says("Only veg today");
      await says(text);
      expect(await saved()).toMatchObject({ orderDiet: null });
      expect((await call("add_to_cart", { dish_id: chicken.id })).code).toBe("OK");
      const vegetarian = await person("veg"); // the same words never touch the profile's diet
      await vegetarian.says(text);
      expect((await vegetarian.call("add_to_cart", { dish_id: chicken.id })).code).toBe("DIET_CONFLICT");
    });

  it("a question in the same message doesn't hide the diet, and isn't one itself", () => {
    expect(orderDietFromText("Only veg today. Does this contain chicken?")).toBe("veg");
    expect(orderDietFromText("Can you check if this is only veg?")).toBeUndefined();
    expect(requestedDiet("Is this Jain?")).toBeUndefined();
  });

  it("a search follows the words of the search only", () => {
    expect(requestedDiet("veg biryani")).toBe("veg");
    expect(requestedDiet("Jain food")).toBe("jain");
    for (const t of ["veg or chicken biryani", "non-veg biryani", "chicken biryani", "not veg"]) expect(requestedDiet(t), t).toBeUndefined();
    expect(dietNeeded("egg fried rice")).toBe("eggetarian");
    for (const t of ["No, chicken biryani", "without egg, chicken biryani", "no prawns, get fish fry"]) expect(dietNeeded(t), t).toBe("nonveg");
    for (const t of ["no chicken", "no chicken, mutton or fish", "without egg", "I'm allergic to peanuts and eggs", "I can't eat prawns", "Is there chicken in this?", "chickpea curry"]) expect(dietNeeded(t), t).toBeUndefined();
  });
});

describe("things to avoid", () => {
  it.each([
    ["Start over, I'm allergic to peanuts and eggs", ["peanut", "egg"]],
    ["Pizza (no peanuts, no eggs) under 300", ["peanut", "egg"]],
    ["Pizza - no peanuts - under 300", ["peanut"]],
    ["Pizza — no peanuts — under 300", ["peanut"]],
    ["No peanuts/eggs", ["peanut", "egg"]],
    ["No peanuts + no eggs", ["peanut", "egg"]],
    ["Allergic to peanuts and/or eggs", ["peanut", "egg"]],
    ["No peanuts 🥜 please", ["peanut"]],
    ["No 🥜 peanuts please", ["peanut"]],
    ["Don't add peanuts 🙏 2 pizzas please", ["peanut"]],
    ["Pizza w/o peanuts", ["peanut"]],
    ["Budget - 350, allergy - peanuts, eggs", ["peanut", "egg"]],
    ["I am allergic to peanuts, eggs and milk. Show me dosas", ["dairy", "peanut", "egg"]],
    ["no peanuts or eggs please", ["peanut", "egg"]],
    ["I have a nut allergy", ["peanut", "tree_nut"]],
    ["peanut and egg allergy", ["peanut", "egg"]],
    ["I can't eat prawns", ["shellfish"]],
    ["I can't have dairy", ["dairy"]],
    ["gluten free and egg-free please", ["gluten", "egg"]],
    ["no peanuts budget 300", ["peanut"]],
    ["allergic to milk but love paneer", ["dairy"]],
    ["a vegetarian dinner without dairy under 350", ["dairy"]],
    ["no tree nuts", ["tree_nut"]],
    ["no peanuts and egg curry", ["peanut"]], // the egg curry is what they want
    ["Don't add peanuts", ["peanut"]],
    ["Please do not include any peanuts", ["peanut"]],
    ["Please avoid peanuts", ["peanut"]],
    ["Without peanuts", ["peanut"]],
    ["I don't want nuts or milk in it", ["dairy", "peanut", "tree_nut"]],
    ["Don't use anything with peanuts", ["peanut"]],
    ["I want to avoid dairy", ["dairy"]],
    ["Is this safe for me, I'm allergic to peanuts and eggs", ["peanut", "egg"]],
  ])("are all read from: %s", (text, allergens) => expect(avoidedAllergens(text)).toEqual(allergens));

  it.each(["I'm not allergic to peanuts", "I don't have a peanut allergy", "No allergies", "Is there no egg in this?", "No paneer please, butter chicken", "No problem with nuts", "egg fried rice please", "no egg curry, get dal", "no nut allergy", "I don't mind peanuts", "Is it nut free?",
    "Can you check if this is nut free?", "Don't avoid peanuts", "Don't remove the peanuts", "I don't want egg fried rice", "Why don't you add peanuts?", "You don't add peanuts, right?"])(
    "are not read from: %s", (text) => expect(avoidedAllergens(text)).toEqual([]));
});

describe("a delivery time", () => {
  it.each(["Something spicy in 30 minutes", "within 30 min", "Do you have pizza in 30 minutes?", "Start over, pizza under ₹300, no peanuts, within 30 minutes"])("is read from: %s", (text) => expect(etaCapFromText(text)).toBe(30));
  it.each(["Will it arrive in 20 minutes?", "will it arrive in 20 minutes", "Why can't it come in 20 minutes?", "I'll be home in 40 minutes", "I have a meeting in 20 minutes", "2 masala dosas"])("is not read from: %s", (text) => expect(etaCapFromText(text)).toBeUndefined());

  // The words, Genie's search and "may the limit be raised?" must all read the same sentence the same way.
  it.each([
    ["Will it arrive in 20 minutes?", 20, null],
    ["Can it arrive in 30 minutes?", 30, null],
    ["Can you deliver in 20 minutes?", 20, null],
    ["Is delivery in 20 minutes possible?", 20, null],
    ["Can you tell me if it will be here in 20 minutes?", 20, null],
    ["Delivery in 20 minutes?", 20, null],
    ["It says it will arrive in 20 minutes", 20, null],
    ["Which restaurants deliver in 20 minutes?", 20, null],
    ["Only show food arriving within 20 minutes", 20, 20],
    ["I need delivery within 30 minutes", 30, 30],
    ["Can you get me a pizza in 30 minutes?", 30, 30],
    ["It must arrive within 30 minutes", 30, 30],
    ["Will it be spicy? I need it within 30 minutes", 30, 30],
  ] as const)("%s (Genie searches with %i minutes) saves %s", async (text, searched, expected) => {
    expect(etaCapFromText(text) ?? null).toBe(expected);
    expect(searchCaps({ max_eta_minutes: searched }, text).max_eta_minutes ?? null).toBe(expected);

    const { says, call, saved } = await person();
    await says(text);
    expect((await saved()).maxEtaMinutes).toBe(expected);

    // 15 minutes were saved before: a question can't raise it, and a new wish can't either without the user's yes.
    const hurried = await person();
    await hurried.says("within 15 minutes");
    await hurried.says(text);
    expect((await hurried.saved()).maxEtaMinutes).toBe(15);
    if (expected === null) {
      expect(asksToRelaxEta(text, searched)).toBe(false);
      expect((await hurried.call("set_cart_limits", { max_eta_minutes: searched, user_request: text })).code).toBe("LIMIT_RAISE_NOT_ALLOWED");
      expect((await hurried.saved()).maxEtaMinutes).toBe(15);
    } else {
      expect((await call("view_cart")).active_limits).toMatchObject({ max_eta_minutes: expected });
    }
  });

  it("a question about it doesn't block the order", async () => {
    const { says, call } = await person();
    await call("add_to_cart", { dish_id: chicken.id });
    await says("Will it arrive in 20 minutes?");
    expect((await call("preview_order")).code).toBe("OK");
  });
});

describe("starting over", () => {
  it.each(["Start over", "I want to start over", "Can we start over?", "Could you start a new order please", "Let me start again", "Start over. Do you have pizza under 300?", "ok, new order: 2 dosas", "naya order",
    "I want to start over, don't add peanuts", "Start over dont add peanuts", "Don't add peanuts and start over", "I don't like this, start over", "Never mind, start over", "Restart my order, no peanuts", "I want to restart"])(
    "is asked for in: %s", (text) => expect(asksToStartOver(text)).toBe(true));

  it.each(["Why did you start over?", "Is this a new order?", "Don't start over", "What happens if I start over?", "Where is my new order?", "How do I start a new order?", "I already placed a new order", "Should I start over?", "yes, place the order",
    "Please don't start over, add a dosa", "Don't clear the cart and start over", "Start over? No, don't", "Start over, no wait, don't", "Don't restart", "Can you restart the chat?", "Start a new order after this one arrives", "I'll start over later"])(
    "is not asked for in: %s", (text) => expect(asksToStartOver(text)).toBe(false));

  it("drops the old limits and saves all the new ones", async () => {
    const { says, call, limits } = await person();
    await says("under 150");
    await call("add_to_cart", { dish_id: vegDish(0, 150).id });
    await says("I want to start over. I'm allergic to peanuts and eggs, my budget is 300");
    expect((await call("view_cart")).items).toEqual([]);
    expect(await limits()).toMatchObject({ max_total: 300, blocked_allergens: ["peanut", "egg"] });
  });

  it.each([
    ["I want to start over, don't add peanuts", null],
    ["Start over, pizza under ₹300, no peanuts", 300],
    ["Start over and do not include peanuts", null],
    ["Start over. Please avoid peanuts, budget ₹300", 300],
    ["Let's start over without peanuts", null],
  ] as const)("empties the cart, drops the old order's limits and keeps the new ones and the profile: %s", async (text, total) => {
    const { says, call, saved, limits } = await person("nonveg", ["egg"]); // the profile's allergy
    await says("Only veg today, ₹200 each, total 500, within 60 minutes, no soy");
    expect(await saved()).toMatchObject({ orderDiet: "veg", maxItemPrice: 200, maxTotal: 500, maxEtaMinutes: 60, extraAllergens: ["soy"] });
    const safe = menu.find((d) => d.veg_type === "veg" && d.price <= 200 && !d.allergens.some((a) => ["egg", "soy"].includes(a)))!;
    expect((await call("add_to_cart", { dish_id: safe.id })).code).toBe("OK");

    await says(text);
    expect((await call("view_cart")).items).toEqual([]);
    expect(await saved()).toMatchObject({ orderDiet: null, maxItemPrice: null, maxTotal: total, maxEtaMinutes: null, extraAllergens: ["peanut"] });
    expect((await limits()).blocked_allergens).toEqual(["peanut", "egg"]);
    for (const allergen of ["peanut", "egg"]) expect((await call("add_to_cart", { dish_id: withAllergen(allergen).id })).code).toBe("ALLERGEN_CONFLICT");
  });

  const LIMITS = { orderDiet: "veg", maxItemPrice: 200, maxTotal: 400, maxEtaMinutes: 60, extraAllergens: ["peanut"] };
  it.each([
    ["Start over but keep my budget", {}],
    ["Start over, same limits as before", {}],
    ["Start over without changing my budget", {}],
    ["Start over, but don't remove the peanut restriction", {}],
    ["New order please. The budget stays the same.", {}],
    ["Naya order, budget wahi", {}],
    ["Start over, same limits, and don't add eggs", { extraAllergens: ["peanut", "egg"] }],
    ["Start over with the same limits, but increase my budget to 600", { maxTotal: 600 }],
  ])("empties the cart but keeps the limits: %s", async (text, changed) => {
    const { says, call, saved } = await person();
    await says("Only veg today, ₹200 each, total 400, within 60 minutes, no peanuts");
    const safe = menu.find((d) => d.veg_type === "veg" && d.price <= 200 && !d.allergens.includes("peanut"))!;
    expect((await call("add_to_cart", { dish_id: safe.id })).code).toBe("OK");
    expect(await saved()).toMatchObject(LIMITS);

    await says(text);
    expect((await call("view_cart")).items).toEqual([]);
    expect(await saved()).toMatchObject({ ...LIMITS, ...changed });
  });

  it("an MCP client's clear_cart keeps them too, and adds what the message says to avoid", async () => {
    const { says, call } = await person();
    await says("Only veg today, under 400, no peanuts");
    const cleared = await call("clear_cart", { user_request: "Start over with the same budget, and don't add eggs" });
    expect(cleared).toMatchObject({ code: "OK", active_limits: { diet: "veg", max_total: 400, blocked_allergens: ["peanut", "egg"] } });
  });

  it("a new amount is a new limit, not the old one: \"keep the budget at 500\"", async () => {
    const { says, saved } = await person();
    await says("Only veg today, under 400");
    await says("Start over, keep the budget at 500");
    expect(await saved()).toMatchObject({ orderDiet: null, maxTotal: 500 });
  });

  it.each(["Clear the cart, but don't reset my budget", "Empty the cart and keep my limits"])("is not asked for in \"%s\": an ordinary clear, and the limits stay", async (text) => {
    const { says, call } = await person();
    await says("Only veg today, under 400");
    await call("add_to_cart", { dish_id: vegDish(0, 200).id });
    expect(await call("clear_cart", { user_request: text })).toMatchObject({ code: "OK", items: [], active_limits: { diet: "veg", max_total: 400 } });
  });

  it.each(["Start over but keep the items", "Start over without clearing my cart", "Don't clear the cart or my budget"])("is unclear in \"%s\", so the cart stays", async (text) => {
    const { says, call } = await person();
    await call("add_to_cart", { dish_id: vegDish(0, 200).id });
    await says(text);
    expect((await call("clear_cart", { user_request: text })).code).toBe("VALIDATION_ERROR");
    expect((await call("view_cart")).items).toHaveLength(1);
  });

  it("\"Don't start over\" keeps the cart and every limit", async () => {
    const { says, call, saved } = await person();
    await says("Only veg today, under 400");
    await call("add_to_cart", { dish_id: vegDish(0, 200).id });
    const before = await saved();
    await says("Don't start over");
    expect((await call("clear_cart", { user_request: "Don't start over" })).code).toBe("VALIDATION_ERROR"); // not even if a model asks for it
    expect(await saved()).toEqual(before);
    expect((await call("view_cart")).items).toHaveLength(1);

    const cleared = await call("clear_cart", { user_request: "I don't like it, clear the cart please" });
    expect(cleared).toMatchObject({ code: "OK", items: [], active_limits: { diet: "veg", max_total: 400 } }); // a normal clear still works, and keeps the limits
  });
});
