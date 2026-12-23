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
import { orders } from "@/db/schema";
import { asksToRaiseBudget, asksToRelaxEta, asksToStartOver, budgetFromText } from "@/lib/domain/limits";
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

async function mcpUser() {
  const userId = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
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
