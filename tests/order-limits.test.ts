/**
 * Limits for one order, read from the user's own words: a diet, a price per dish, a delivery
 * time, things to avoid, and "start over". Saving a limit by mistake is worse than missing one:
 * a mistake refuses dishes the user asked for, while a missed limit can still be saved by
 * Genie's model or by any MCP client. So only clear wording counts.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db/client";
import { avoidedAllergens, dietNeeded, orderDietFromText, requestedDiet } from "@/lib/domain/diet";
import { asksToRaiseBudget, asksToRaiseItemCap, asksToStartOver, budgetFromText, etaCapFromText, itemCapFromText } from "@/lib/domain/limits";
import { searchCaps } from "@/lib/genie/agent";
import { applyStatedBudget, viewCart } from "@/lib/services/cart";
import { buildMcpServer } from "@/mcp/server";
import { makeUser } from "./helpers";
import dishesJson from "../data/dishes.json";
import restaurantsJson from "../data/restaurants.json";

const db = getDb();
const clients: Client[] = [];
afterAll(async () => {
  await Promise.all(clients.map((c) => c.close()));
  await closeDb();
});

const open = new Set(restaurantsJson.filter((r) => r.is_open && r.city === "Bengaluru").map((r) => r.id));
const menu = dishesJson.filter((d) => open.has(d.restaurant_id));
const chicken = menu.find((d) => /chicken/i.test(d.name) && d.price < 400)!;
const vegDish = (min: number, max: number) => menu.find((d) => d.veg_type === "veg" && d.price > min && d.price <= max)!;

async function person(diet = "nonveg", allergens: string[] = []) {
  const userId = await makeUser({ diet, allergens, city: "Bengaluru" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await buildMcpServer(db, userId).connect(b);
  const client = new Client({ name: "external", version: "1.0.0" });
  await client.connect(a);
  clients.push(client);
  return {
    /** What Genie saves from a message before its model runs. */
    says: (text: string) => applyStatedBudget(db, userId, text),
    limits: async () => (await viewCart(db, userId)).active_limits,
    call: async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client.callTool({ name, arguments: args });
      const body = (r.structuredContent ?? JSON.parse((r.content as { text: string }[])[0].text)) as Record<string, unknown>;
      return { ...body, code: r.isError ? (body.error as { code: string }).code : "OK" } as Record<string, unknown> & { code: string };
    },
  };
}

describe("a price per dish", () => {
  it.each([
    ["₹200 each, total 500", 200, 500],
    ["each dish under 200, total 500", 200, 500],
    ["every dish under 200", 200, null],
    ["per-dish limit 200, total under 500", 200, 500],
    ["My budget is 200 each", 200, null],
    ["max 200 per plate", 200, null],
    ["two samosas under 40 each", 40, null],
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
  ])("are all read from: %s", (text, allergens) => expect(avoidedAllergens(text)).toEqual(allergens));

  it.each(["I'm not allergic to peanuts", "I don't have a peanut allergy", "No allergies", "Is there no egg in this?", "No paneer please, butter chicken", "No problem with nuts", "egg fried rice please", "no egg curry, get dal", "no nut allergy", "I don't mind peanuts", "Is it nut free?"])(
    "are not read from: %s", (text) => expect(avoidedAllergens(text)).toEqual([]));
});

describe("a delivery time", () => {
  it.each(["Something spicy in 30 minutes", "within 30 min", "Do you have pizza in 30 minutes?", "Start over, pizza under ₹300, no peanuts, within 30 minutes"])("is read from: %s", (text) => expect(etaCapFromText(text)).toBe(30));
  it.each(["Will it arrive in 20 minutes?", "will it arrive in 20 minutes", "Why can't it come in 20 minutes?", "I'll be home in 40 minutes", "I have a meeting in 20 minutes", "2 masala dosas"])("is not read from: %s", (text) => expect(etaCapFromText(text)).toBeUndefined());

  it("a question about it doesn't block the order", async () => {
    const { says, call } = await person();
    await call("add_to_cart", { dish_id: chicken.id });
    await says("Will it arrive in 20 minutes?");
    expect((await call("preview_order")).code).toBe("OK");
  });
});

describe("starting over", () => {
  it.each(["Start over", "I want to start over", "Can we start over?", "Could you start a new order please", "Let me start again", "Start over. Do you have pizza under 300?", "ok, new order: 2 dosas", "naya order"])(
    "is asked for in: %s", (text) => expect(asksToStartOver(text)).toBe(true));

  it.each(["Why did you start over?", "Is this a new order?", "Don't start over", "What happens if I start over?", "Where is my new order?", "How do I start a new order?", "I already placed a new order", "Should I start over?", "yes, place the order"])(
    "is not asked for in: %s", (text) => expect(asksToStartOver(text)).toBe(false));

  it("drops the old limits and saves all the new ones", async () => {
    const { says, call, limits } = await person();
    await says("under 150");
    await call("add_to_cart", { dish_id: vegDish(0, 150).id });
    await says("I want to start over. I'm allergic to peanuts and eggs, my budget is 300");
    expect((await call("view_cart")).items).toEqual([]);
    expect(await limits()).toMatchObject({ max_total: 300, blocked_allergens: ["peanut", "egg"] });
  });
});
