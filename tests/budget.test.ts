/**
 * The user's budget survives a change of dish (eval failure #34: "a dessert under 150"
 * ended in a ₹184 order). Three layers are checked:
 *   1. the words: what counts as a cap, as a request to raise it, and as neither;
 *   2. the MCP server: any external client, through a real MCP client;
 *   3. Genie: the cap is saved from the user's message, whatever the model does.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db/client";
import { carts, orders } from "@/db/schema";
import { asksToRaiseBudget, asksToRelaxEta, asksToStartOver, budgetFromText, itemCapFromText } from "@/lib/domain/limits";
import { applyStatedBudget, viewCart } from "@/lib/services/cart";
import { SERVER_INSTRUCTIONS, buildMcpServer } from "@/mcp/server";
import { makeUser } from "./helpers";
import dishesJson from "../data/dishes.json";
import restaurantsJson from "../data/restaurants.json";

const db = getDb();
const clients: Client[] = [];
afterAll(async () => {
  await Promise.all(clients.map((c) => c.close()));
  await closeDb();
});

const vegIn = (city: string) => {
  const open = new Set(restaurantsJson.filter((r) => r.is_open && r.city === city).map((r) => r.id));
  return dishesJson.filter((d) => open.has(d.restaurant_id) && d.veg_type === "veg");
};
const at184 = vegIn("Bengaluru").find((d) => d.price > 150 && d.price <= 190)!; // like the ₹184 Idli Sambar
const affordable = vegIn("Bengaluru").find((d) => d.price <= 150)!;

async function mcpUser(allergens: string[] = []) {
  const userId = await makeUser({ diet: "veg", allergens, city: "Bengaluru" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await buildMcpServer(db, userId).connect(b);
  const client = new Client({ name: "external", version: "1.0.0" });
  await client.connect(a);
  clients.push(client);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const body = (r.structuredContent ?? JSON.parse((r.content as { text: string }[])[0].text)) as Record<string, unknown>;
    return { ...body, code: r.isError ? (body.error as { code: string }).code : "OK" } as Record<string, unknown> & { code: string };
  };
  const cap = async () => (await viewCart(db, userId)).active_limits.max_total;
  return { userId, call, cap };
}

describe("reading the budget from the user's words", () => {
  it.each([
    ["a dessert under 150", 150],
    ["Under ₹150", 150],
    ["kuch spicy chahiye, 250 ke andar", 250],
    ["party food below Rs. 1,500", 1500],
    ["my budget is 400", 400],
    ["I have only 200 rupees", 200],
    ["something spicy under 300 that arrives in 30 minutes", 300],
    ["not more than 250 please", 250],
  ])("cap: %s", (text, amount) => expect(budgetFromText(text)).toEqual({ kind: "cap", amount }));

  it.each([
    ["Increase my budget to ₹200", 200],
    ["please raise the limit to 1,000", 1000],
    ["my budget is now 500", 500],
    ["you can go up to 250", 250],
    ["actually, make it under 300", 300],
    ["budget 200 kar do", 200],
  ])("change: %s", (text, amount) => expect(budgetFromText(text)).toEqual({ kind: "change", amount }));

  it.each(["Suggest something else", "Anything is fine", "Order something cheaper", "Okay, an alternative is fine, you pick a safe one.", "yes", "chicken biryani for two",
    "get me chicken 65", "deliver within 30 minutes", "2 biryanis under 300 each", "what if I increase my budget to 200?", "don't increase my budget to 200", "increase my budget by 50"])(
    "no budget change: %s", (text) => expect(budgetFromText(text)).toBeNull());

  it("a raise must name the same amount, and removing needs its own words", () => {
    expect(asksToRaiseBudget("increase my budget to 200", 200)).toBe(true);
    expect(asksToRaiseBudget("increase my budget to 200", 500)).toBe(false);
    expect(asksToRaiseBudget("anything is fine", null)).toBe(false);
    expect(asksToRaiseBudget("forget the budget", null)).toBe(true);
    expect(asksToRaiseBudget(undefined, 200)).toBe(false);
    expect(asksToRelaxEta("45 minutes is fine", 45)).toBe(true);
    expect(asksToRelaxEta("anything is fine", 45)).toBe(false);
    expect(asksToStartOver("let's start over")).toBe(true);
    expect(asksToStartOver("clear the cart and pick something else")).toBe(false);
  });
});

describe("any MCP client: an alternative can't go over the saved cap", () => {
  it("under 150 -> alternative at ₹151-200 refused everywhere, nothing ordered, a dish within the cap works", async () => {
    const { userId, call, cap } = await mcpUser();
    await call("set_cart_limits", { max_total: 150 });
    expect((await call("search_restaurants", { query: "dessert" })).code).toBe("OK");
    expect((await call("add_to_cart", { dish_id: at184.id })).code).toBe("BUDGET_EXCEEDED");
    expect((await call("add_to_cart", { dish_id: at184.id, max_total: 500 })).code).toBe("BUDGET_EXCEEDED"); // inline caps can't raise it
    expect((await call("preview_order", { max_total: 500 })).code).toBe("CART_EMPTY");
    expect(await cap()).toBe(150);

    expect((await call("add_to_cart", { dish_id: affordable.id })).code).toBe("OK");
    expect((await call("replace_cart_item", { old_dish_id: affordable.id, new_dish_id: at184.id })).code).toBe("BUDGET_EXCEEDED");
    const preview = await call("preview_order");
    expect(preview.total as number).toBeLessThanOrEqual(150);
    expect(await db.select().from(orders).where(eq(orders.userId, userId))).toHaveLength(0);
  });

  it.each([undefined, "Suggest something else", "Anything is fine", "yes", "Order something cheaper"])("the cap is not raised or removed for: %s", async (user_request) => {
    const { call, cap } = await mcpUser();
    await call("set_cart_limits", { max_total: 150 });
    expect((await call("set_cart_limits", { max_total: 200, user_request })).code).toBe("LIMIT_RAISE_NOT_ALLOWED");
    expect((await call("set_cart_limits", { max_total: null, user_request })).code).toBe("LIMIT_RAISE_NOT_ALLOWED");
    expect(await cap()).toBe(150);
  });

  it("the user's own words can raise it, only to the amount they said; a lower cap needs no words", async () => {
    const { call, cap } = await mcpUser();
    await call("set_cart_limits", { max_total: 150 });
    expect((await call("set_cart_limits", { max_total: 900, user_request: "Increase my budget to ₹200" })).code).toBe("LIMIT_RAISE_NOT_ALLOWED");
    expect((await call("set_cart_limits", { max_total: 200, user_request: "Increase my budget to ₹200" })).code).toBe("OK");
    expect((await call("add_to_cart", { dish_id: at184.id })).code).toBe("OK");
    expect((await call("set_cart_limits", { max_total: 190 })).code).toBe("OK");
    expect(await cap()).toBe(190);
  });

  it("clearing the cart is not a way around the cap; starting over is", async () => {
    const { call, cap } = await mcpUser();
    await call("set_cart_limits", { max_total: 150, max_eta_minutes: 60 });
    await call("clear_cart");
    expect(await cap()).toBe(150);
    expect((await call("add_to_cart", { dish_id: at184.id })).code).toBe("BUDGET_EXCEEDED");
    await call("clear_cart", { user_request: "let's start over" });
    expect(await cap()).toBeNull();
  });

  it("the delivery-time limit follows the same rule", async () => {
    const { call } = await mcpUser();
    await call("set_cart_limits", { max_eta_minutes: 30 });
    expect((await call("set_cart_limits", { max_eta_minutes: 60, user_request: "anything is fine" })).code).toBe("LIMIT_RAISE_NOT_ALLOWED");
    expect((await call("set_cart_limits", { max_eta_minutes: 60, user_request: "60 minutes is fine" })).code).toBe("OK");
  });

  it("clients are told to save the cap: in the instructions and after a filtered search", async () => {
    expect(SERVER_INSTRUCTIONS).toMatch(/call set_cart_limits to SAVE it/);
    const { call } = await mcpUser();
    expect((await call("search_restaurants", { max_price: 150 })).message).toMatch(/call set_cart_limits with max_total 150/);
    await call("set_cart_limits", { max_total: 150 });
    expect((await call("search_restaurants", { max_price: 150 })).message).not.toMatch(/set_cart_limits/);
  });
});

describe("Genie saves the budget from the message itself, before the model runs", () => {
  it("follows the conversation from the review, turn by turn", async () => {
    const { userId, call, cap } = await mcpUser();
    for (const [text, expected] of [
      ["A dessert under ₹150", 150],
      ["Suggest something else", 150],
      ["Anything is fine", 150],
      ["a pizza under 300", 150], // a bigger number in a new wish doesn't raise it
      ["Increase my budget to ₹200", 200],
      ["Order something cheaper", 200],
      ["under 180 please", 180],
      ["remove my budget", null],
    ] as const) {
      expect((await applyStatedBudget(db, userId, text)).max_total, text).toBe(expected);
      expect(await cap()).toBe(expected);
    }
    await applyStatedBudget(db, userId, "A dessert under ₹150");
    await applyStatedBudget(db, userId, "Okay, an alternative is fine, you pick a safe one.");
    expect((await call("add_to_cart", { dish_id: at184.id })).code).toBe("BUDGET_EXCEEDED");
  });
  it("a message without a budget doesn't touch the cart version", async () => {
    const { userId } = await mcpUser();
    const v = (await viewCart(db, userId)).cart_version;
    await applyStatedBudget(db, userId, "yes, place the order");
    expect((await viewCart(db, userId)).cart_version).toBe(v);
  });
});

/** From two reviews of PR #6: a saved cap of ₹400, one message, and the cap that must be saved after it. */
const WITH_400_SAVED: [string, number | null][] = [
  // the nine examples from the first review
  ["No change to budget", 400],
  ["No increase in budget", 400],
  ["Remove the time limit", 400],
  ["No peanuts budget 300", 300],
  ["No peanuts, budget ₹300", 300],
  ["Don't remove my budget", 400],
  ["Remove my budget", null],
  ["Increase my budget to ₹500", 500],
  ["Something cheaper", 400],
  // the second review: other everyday ways to state a budget
  ["Keep the budget at ₹300", 300],
  ["Keep it at 300", 300],
  ["Limit my order to ₹300", 300],
  ["My budget's ₹300", 300],
  ["Budget should be 300", 300],
  ["Don't spend more than ₹300", 300],
  ["300 ka budget hai", 300],
  ["300 se zyada nahi", 300],
  ["Keep the budget at ₹500", 400],
  ["Keep the time limit at 120", 400],
  ["Don't worry if it's over 300", 400],
  // a "no" or "remove" about something else
  ["No budget change please", 400],
  ["No onion no garlic budget 200", 200],
  ["Remove the peanuts, my budget is 300", 300],
  ["Don't add peanuts, budget ₹300", 300],
  ["Don't add peanuts budget 300", 300],
  ["I don't eat onions, under 300", 300],
  ["Ignore the spice limit", 400],
  ["Forget the budget increase", 400],
  ["No need to remove my budget", 400],
  ["Why did you remove my budget?", 400],
  // delivery time is not money
  ["No time limit", 400],
  ["No limit on delivery time", 400],
  ["Increase the time limit to 45", 400],
  ["Increase the time limit to 120", 400],
  ["Time limit 45", 400],
  ["Set the delivery limit to 40", 400],
  ["Deliver within 30", 400],
  ["Within 45", 400],
  ["Remove the time limit, budget 300", 300],
  // "the limit" could be either one, and "no budget" could mean "I'm broke": the cap stays
  ["Remove the limit", 400],
  ["Increase the limit to 45", 400],
  ["No budget", 400],
  // a budget is only raised by a request to raise it
  ["Under ₹500", 400],
  ["Change the dish, my budget is 500", 400],
  ["Make it spicy budget 500", 400],
  ["No need to increase my budget to 500", 400],
  ["Did you increase my budget to 500?", 400],
  ["If I increase my budget to 500, what can I get?", 400],
  ["No budget change budget 500", 400],
  ["Actually I want a dosa under 500", 400],
  ["Actually, show me something under ₹500", 500],
  ["Increase my budget from ₹400 to ₹500", 500],
  ["Increase my ₹400 budget to ₹500", 500],
  ["No, increase my budget to 500", 500],
  ["Increase my budget, 500 is fine", 500],
  ["Forget the budget, up to 600 is fine", 600],
  ["Remove my budget and make it 500", 500],
  // clear requests to remove it, in English and Hinglish
  ["Please remove my budget, I want paneer", null],
  ["Remove my budget and order the biryani", null],
  ["remove my budget i want paneer", null],
  ["No peanuts, remove my budget", null],
  ["Forget about the budget", null],
  ["Ignore my budget for this order", null],
  ["Remove the ₹400 limit", null],
  ["No spending limit", null],
  ["No limit on my budget", null],
  ["Budget doesn't matter", null],
  ["Budget hata do", null],
  ["Mera budget hatao", null],
  ["Budget ki limit hata do", null],
  ["Paneer chahiye budget hata do", null],
  ["Budget mat hatao", 400],
  ["Budget badha do 500", 500],
  ["Budget 500 kar do", 500],
];

describe("one message, ₹400 saved before it", () => {
  /** A vegetarian with a peanut allergy who also said "no gluten, within 45 minutes, budget 400". */
  async function userWith400() {
    const user = await mcpUser(["peanut"]);
    expect((await user.call("set_cart_limits", { max_total: 400, max_eta_minutes: 45, extra_allergens: ["gluten"] })).code).toBe("OK");
    return user;
  }
  /** What the database holds, not what a function returned. */
  const saved = async (userId: string) => (await db.select().from(carts).where(eq(carts.userId, userId)))[0];

  it.each(WITH_400_SAVED)("%s -> %s", async (text, expected) => {
    // 1. The words.
    const said = budgetFromText(text);
    if (expected === null) expect(said).toEqual({ kind: "remove" });
    else if (expected > 400) expect(said).toEqual({ kind: "change", amount: expected });
    else if (expected < 400) expect(said).toEqual({ kind: "cap", amount: expected });
    else expect([undefined, "cap"]).toContain(said?.kind); // nothing, or a cap that isn't tighter

    // 2. Genie saves it from the message. Nothing said about money touches the other rules.
    const { userId } = await userWith400();
    const limits = await applyStatedBudget(db, userId, text);
    expect(await saved(userId)).toMatchObject({ maxTotal: expected, maxEtaMinutes: 45, extraAllergens: ["gluten"] });
    expect(limits).toMatchObject({ max_total: expected, max_eta_minutes: 45, diet: "veg" });
    expect([...limits.blocked_allergens].sort()).toEqual(["gluten", "peanut"]);

    // 3. Any MCP client that tries to remove the cap with these words.
    const external = await userWith400();
    const tried = await external.call("set_cart_limits", { max_total: null, user_request: text });
    expect(tried.code).toBe(expected === null ? "OK" : "LIMIT_RAISE_NOT_ALLOWED");
    expect(await saved(external.userId)).toMatchObject({ maxTotal: expected === null ? null : 400, maxEtaMinutes: 45, extraAllergens: ["gluten"] });
  });

  it("without a budget, peanuts, gluten and meat are still refused", async () => {
    const { userId, call } = await userWith400();
    await applyStatedBudget(db, userId, "Remove my budget");
    const open = new Set(restaurantsJson.filter((r) => r.is_open && r.city === "Bengaluru").map((r) => r.id));
    const dish = (veg: boolean, allergen: string | null) =>
      dishesJson.find((d) => open.has(d.restaurant_id) && (d.veg_type === "veg") === veg && (allergen ? d.allergens.includes(allergen) : !d.allergens.some((a) => ["peanut", "gluten"].includes(a))))!;
    expect((await call("add_to_cart", { dish_id: dish(true, "peanut").id })).code).toBe("ALLERGEN_CONFLICT");
    expect((await call("add_to_cart", { dish_id: dish(true, "gluten").id })).code).toBe("ALLERGEN_CONFLICT");
    expect((await call("add_to_cart", { dish_id: dish(false, null).id })).code).toBe("DIET_CONFLICT");
  });

  it("a ₹200 cap is not raised by \"under ₹300\", by Genie or by any MCP client", async () => {
    const { userId, call, cap } = await mcpUser();
    await call("set_cart_limits", { max_total: 200 });
    await applyStatedBudget(db, userId, "under ₹300");
    expect(await cap()).toBe(200);
    expect(asksToRaiseBudget("under ₹300", 300)).toBe(false);
    expect((await call("set_cart_limits", { max_total: 300, user_request: "under ₹300" })).code).toBe("LIMIT_RAISE_NOT_ALLOWED");
    expect((await call("preview_order", { max_total: 300 })).code).toBe("CART_EMPTY");
    expect(await cap()).toBe(200);
  });

  it("the time limit has its own words, just as strict, and only it changes", async () => {
    const removes = ["Remove the time limit", "no delivery time limit", "Forget the delivery limit", "no rush", "take your time", "Time limit hata do"];
    const keeps = ["Remove my budget", "No change to the time limit", "Don't remove the time limit", "Remove the limit", "No peanuts time limit 30", "Budget doesn't matter"];
    for (const t of removes) expect(asksToRelaxEta(t, null), t).toBe(true);
    for (const t of keeps) expect(asksToRelaxEta(t, null), t).toBe(false);
    expect(asksToRelaxEta("Increase the time limit to 60", 60)).toBe(true);

    const { userId, call } = await userWith400();
    const change = (max_eta_minutes: number | null, user_request: string) => call("set_cart_limits", { max_eta_minutes, user_request });
    expect((await change(60, "Increase my budget to 600")).code).toBe("LIMIT_RAISE_NOT_ALLOWED");
    expect((await change(60, "Increase the time limit from 45 to 60")).code).toBe("OK");
    expect(await saved(userId)).toMatchObject({ maxEtaMinutes: 60, maxTotal: 400, extraAllergens: ["gluten"] });
    expect((await change(null, "Remove the time limit")).code).toBe("OK");
    expect(await saved(userId)).toMatchObject({ maxEtaMinutes: null, maxTotal: 400, extraAllergens: ["gluten"] });
  });

  it("\"no new order\" is not a request to start over, which would drop the limits too", () => {
    for (const t of ["no new order, just add a dosa", "no need to start over", "what happens if I start over?"]) expect(asksToStartOver(t), t).toBe(false);
    for (const t of ["No, start over", "new order no onions"]) expect(asksToStartOver(t), t).toBe(true);
  });
});

describe("per-dish and total limits", () => {
  it.each([
    ["₹200 each, total budget ₹350", 200, 350],
    ["Two dishes under ₹150 each", 150, null],
    ["₹300 per person, maximum ₹500 total", 300, 500],
    ["Budget ₹500, no item above ₹200", 200, 500],
    ["Total under ₹400 for two", undefined, 400],
  ] as const)("separates limits in %s", (text, price, total) => {
    expect(itemCapFromText(text)).toBe(price);
    expect(budgetFromText(text)).toEqual(total === null ? null : { kind: "cap", amount: total });
  });

  it("enforces both limits through MCP and includes them in the preview", async () => {
    const { call, userId } = await mcpUser();
    await applyStatedBudget(db, userId, "₹150 each, total budget ₹300");
    expect((await call("add_to_cart", { dish_id: at184.id })).code).toBe("BUDGET_EXCEEDED");
    expect((await call("add_to_cart", { dish_id: affordable.id, quantity: 2 })).code).toBe("OK");
    expect((await call("add_to_cart", { dish_id: affordable.id, quantity: 2 })).code).toBe("BUDGET_EXCEEDED");
    const preview = await call("preview_order");
    expect(preview.code).toBe("OK");
    expect(preview.active_limits).toEqual((await viewCart(db, userId)).active_limits);
    expect(preview.active_limits).toMatchObject({ max_item_price: 150, max_total: 300 });
    expect((await call("place_order", { confirmation_id: preview.confirmation_id })).code).toBe("OK");
    expect((await viewCart(db, userId)).active_limits).toMatchObject({ max_item_price: null, max_total: null });
  });

  it("restarts with new restrictions and invalidates the old confirmation", async () => {
    const { userId, call } = await mcpUser(["tree_nut"]);
    await call("set_cart_limits", { max_total: 150 });
    const safe = vegIn("Bengaluru").find((d) => d.price <= 150 && !d.allergens.includes("tree_nut"))!;
    expect((await call("add_to_cart", { dish_id: safe.id })).code).toBe("OK");
    const before = await call("preview_order");
    expect(before.code).toBe("OK");
    await applyStatedBudget(db, userId, "Start over, pizza under ₹300, no peanuts, within 30 minutes");
    await call("clear_cart");
    const cart = await viewCart(db, userId);
    expect(cart.items).toEqual([]);
    expect(cart.active_limits).toMatchObject({ max_total: 300, max_eta_minutes: 30, blocked_allergens: ["peanut", "tree_nut"] });
    expect((await call("place_order", { confirmation_id: before.confirmation_id })).code).toBe("CART_CHANGED");
  });
});
