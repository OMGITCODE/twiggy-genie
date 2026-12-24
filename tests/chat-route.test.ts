/**
 * The real /api/chat route with a scripted Gemini: what the user is told when a
 * model fails at the start, in the middle, or after the order already went through,
 * and that a model can't change the user's limits by making up their words.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, getDb } from "@/db/client";
import { issueToken } from "@/lib/auth/tokens";
import { FINISH_REPLY } from "@/lib/genie/consent";
import { clearModelHealth } from "@/lib/genie/model-health";
import { addToCart, setCartLimits, viewCart } from "@/lib/services/cart";
import { previewOrder } from "@/lib/services/checkout";
import { listOrders } from "@/lib/services/orders";
import { makeUser } from "./helpers";
import restaurantsJson from "../data/restaurants.json";
import dishesJson from "../data/dishes.json";

type Part = { type: string; [k: string]: unknown };
/** The scripted replies, one per model call: stream parts, or an HTTP error status. `withoutTools`: the reply when tools are switched off. */
const gemini = vi.hoisted(() => ({ replies: [] as (Part[] | number)[], withoutTools: null as Part[] | null, asked: [] as string[], prompt: [] as unknown[] }));
vi.mock("@ai-sdk/google", async () => {
  const { MockLanguageModelV4, convertArrayToReadableStream } = await import("ai/test");
  const google = (id: string) =>
    new MockLanguageModelV4({
      modelId: id,
      doStream: async ({ prompt, toolChoice }) => {
        gemini.asked.push(id);
        gemini.prompt = prompt;
        const reply = (toolChoice?.type === "none" && gemini.withoutTools) || (gemini.replies.shift() ?? 503);
        if (typeof reply === "number") throw Object.assign(new Error("The model is overloaded"), { statusCode: reply });
        return { stream: convertArrayToReadableStream([{ type: "stream-start", warnings: [] }, ...reply] as never) };
      },
    });
  return { google };
});
const { POST } = await import("@/app/api/chat/route");
const { MAX_STEPS, modelOrder } = await import("@/lib/genie/agent");

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
const finish = (unified: string): Part => ({ type: "finish", finishReason: { unified, raw: undefined }, usage });
const says = (text: string): Part[] => [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: text }, { type: "text-end", id: "t" }, finish("stop")];
const calls = (toolName: string, input: unknown): Part[] => [{ type: "tool-call", toolCallId: `call_${toolName}`, toolName, input: JSON.stringify(input) }, finish("tool-calls")];
const overloaded: Part = { type: "error", error: { message: "The model is overloaded", statusCode: 503 } };

const db = getDb();
afterAll(() => closeDb());
beforeEach(() => {
  clearModelHealth();
  gemini.replies = [];
  gemini.withoutTools = null;
  gemini.asked = [];
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = "test-key"; // never used: the model is a fake
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

const open = new Set(restaurantsJson.filter((r) => r.is_open && r.city === "Bengaluru").map((r) => r.id));
const dish = dishesJson.find((d) => open.has(d.restaurant_id) && d.veg_type === "veg" && d.allergens.length === 0 && d.price < 400)!;

/** Sends one message and returns the text, the error and the metadata that reach the browser. */
async function chat(userId: string, text: string, before: object[] = []) {
  const token = await issueToken(db, userId, "mcp", 60_000);
  const res = await POST(new Request("http://test/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ messages: [...before, { id: "last", role: "user", parts: [{ type: "text", text }] }] }),
  }));
  const chunks = (await res.text()).split("\n").filter((l) => l.startsWith("data: {")).map((l) => JSON.parse(l.slice(6)) as { type: string; delta?: string; errorText?: string; messageMetadata?: object });
  return {
    text: chunks.filter((c) => c.type === "text-delta").map((c) => c.delta).join(""),
    error: chunks.find((c) => c.type === "error")?.errorText,
    meta: Object.assign({}, ...chunks.map((c) => c.messageMetadata ?? {})) as { model?: string; skippedModels?: string[] },
  };
}
const [first, second] = modelOrder();

describe("when a model fails during a chat turn", () => {
  it("asks the next model if the first reply is an error inside the stream", async () => {
    gemini.replies = [[overloaded, finish("error")], says("What are you in the mood for?")];
    const r = await chat(await makeUser({ diet: "veg", city: "Bengaluru" }), "I'm hungry");
    expect(r).toMatchObject({ text: "What are you in the mood for?", error: undefined, meta: { model: second, skippedModels: [`${first} 503`] } });
    expect(gemini.asked).toEqual([first, second]);
  });

  it("says why each model failed when none of them answers", async () => {
    const r = await chat(await makeUser({ diet: "veg", city: "Bengaluru" }), "I'm hungry");
    expect(r.error).toMatch(/busy or unavailable.*Nothing was ordered/);
    expect(r.meta.skippedModels).toEqual(modelOrder().map((m) => `${m} 503`));
  });

  it("records a failure in the middle of an answer", async () => {
    gemini.replies = [[{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "Total ₹34" }, overloaded, finish("error")]];
    const r = await chat(await makeUser({ diet: "veg", city: "Bengaluru" }), "I'm hungry");
    expect(r).toMatchObject({ text: "Total ₹34", meta: { model: first, skippedModels: [`${first} 503 mid-answer`] } });
    expect(r.error).toMatch(/Nothing was ordered/);
  });

  it("never says 'nothing was ordered' after the order went through", async () => {
    const u = await makeUser({ diet: "veg", city: "Bengaluru" });
    await addToCart(db, u, { dish_id: dish.id });
    const preview = await previewOrder(db, u);
    gemini.replies = [calls("place_order", { confirmation_id: preview.confirmation_id })]; // then every model is down
    const r = await chat(u, "Yes, place the order");
    expect(await listOrders(db, u)).toHaveLength(1);
    expect(r.error).toMatch(/placed your order/i);
    expect(r.error).not.toMatch(/nothing was ordered/i);
  });

  it("after Try again, the model sees what the broken reply already did, without its half-made tool call", async () => {
    const u = await makeUser({ diet: "veg", city: "Bengaluru" });
    const broken = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "a dosa please" }] },
      {
        id: "a1",
        role: "assistant",
        parts: [
          { type: "dynamic-tool", toolName: "add_to_cart", toolCallId: "c1", state: "output-available", input: { dish_id: dish.id }, output: { cart_version: 1 } },
          { type: "dynamic-tool", toolName: "preview_order", toolCallId: "c2", state: "input-available", input: {} }, // the model failed here
        ],
      },
    ];
    gemini.replies = [says("One dosa is in your cart. Shall I place the order?")];
    const r = await chat(u, FINISH_REPLY, broken);
    expect(r).toMatchObject({ error: undefined, text: "One dosa is in your cart. Shall I place the order?" });
    const seen = JSON.stringify(gemini.prompt);
    expect(seen).toMatch(/"type":"tool-result","toolCallId":"c1"/);
    expect(seen).not.toContain('"c2"');
  });
});

it("ends every turn with an answer, even when the model only wants to look things up", async () => {
  gemini.replies = Array.from({ length: 2 * MAX_STEPS }, (_, i) => calls("get_menu", { restaurant_id: dish.restaurant_id, query: `dish ${i}` }));
  gemini.withoutTools = says("No chicken biryani is available right now.");
  const r = await chat(await makeUser({ diet: "nonveg", city: "Bengaluru" }), "chicken biryani for two");
  expect(r.text).toBe("No chicken biryani is available right now.");
  expect(gemini.asked).toHaveLength(MAX_STEPS);
});

describe("when the model makes up the user's words", () => {
  it("can't remove a saved budget or time limit after \"No change to budget\"", async () => {
    const u = await makeUser({ diet: "veg", city: "Bengaluru" });
    await setCartLimits(db, u, { max_total: 400, max_eta_minutes: 45 });
    gemini.replies = [
      calls("set_cart_limits", { max_total: null, user_request: "Remove my budget" }),
      calls("clear_cart", { user_request: "Start over" }),
      says("Your ₹400 budget stays."),
    ];
    const r = await chat(u, "No change to budget");
    expect(r).toMatchObject({ error: undefined, text: "Your ₹400 budget stays." });
    expect(JSON.stringify(gemini.prompt)).toContain("LIMIT_RAISE_NOT_ALLOWED");
    expect((await viewCart(db, u)).active_limits).toMatchObject({ max_total: 400, max_eta_minutes: 45 });
  });
});

it("preserves this turn's restrictions when the model clears again", async () => {
  const u = await makeUser({ diet: "nonveg", city: "Bengaluru" });
  await setCartLimits(db, u, { max_total: 150 });
  gemini.replies = [calls("clear_cart", {}), says("I will look for vegetarian food.")];
  await chat(u, "New order, veg pizza under ₹300, no peanuts, within 30 minutes");
  const cart = await viewCart(db, u);
  expect(cart.active_limits).toMatchObject({ diet: "veg", max_total: 300, max_eta_minutes: 30, blocked_allergens: ["peanut"] });
});

/** Genie may search with a number from a question. That must not turn the question into a limit. */
describe("a question is not a limit, even when the model uses its number", () => {
  const eta = async (u: string) => (await viewCart(db, u)).active_limits.max_eta_minutes;

  it.each(["Will it arrive in 20 minutes?", "Can you check if delivery takes less than 20 minutes?"])("no time limit is saved after: %s", async (text) => {
    const u = await makeUser({ diet: "veg", city: "Bengaluru" });
    const before = await viewCart(db, u);
    gemini.replies = [calls("search_restaurants", { query: "dosa", max_eta_minutes: 20 }), calls("set_cart_limits", { max_eta_minutes: 20 }), says("Most dosas take about 30 minutes.")];
    expect(await chat(u, text)).toMatchObject({ error: undefined, text: "Most dosas take about 30 minutes." });
    expect(await viewCart(db, u)).toEqual(before); // no limit, and the same cart version
  });

  it("a saved 15-minute limit stays 15", async () => {
    const u = await makeUser({ diet: "veg", city: "Bengaluru" });
    await setCartLimits(db, u, { max_eta_minutes: 15 });
    gemini.replies = [calls("search_restaurants", { max_eta_minutes: 20 }), calls("set_cart_limits", { max_eta_minutes: 20 }), says("It would take longer than 15 minutes.")];
    await chat(u, "Will it arrive in 20 minutes?");
    expect(await eta(u)).toBe(15);
  });

  it.each([["Only show food arriving within 20 minutes", 20], ["Jaldi, 20 minute delivery please", 20], ["I need delivery within 30 minutes", 30]] as const)("a real limit is still saved: %s", async (text, minutes) => {
    const u = await makeUser({ diet: "veg", city: "Bengaluru" });
    gemini.replies = [calls("search_restaurants", { max_eta_minutes: minutes }), says("Here is what arrives in time.")];
    await chat(u, text);
    expect(await eta(u)).toBe(minutes);
  });

  it("\"only veg today\" survives an ingredient question, whatever the model tries", async () => {
    const u = await makeUser({ diet: "nonveg", city: "Bengaluru" });
    gemini.replies = [says("Only veg it is.")];
    await chat(u, "Only veg today");
    gemini.replies = [calls("set_cart_limits", { diet: "nonveg", user_request: "Add chicken" }), says("No, there is no chicken in it.")];
    await chat(u, "Can you check if this contains chicken?");
    expect(JSON.stringify(gemini.prompt)).toContain("LIMIT_RAISE_NOT_ALLOWED");
    expect((await viewCart(db, u)).active_limits.diet).toBe("veg");
  });

  it("\"don't start over\" keeps the cart, even when the model clears it", async () => {
    const u = await makeUser({ diet: "veg", city: "Bengaluru" });
    await addToCart(db, u, { dish_id: dish.id, max_total: 400 });
    const before = await viewCart(db, u);
    gemini.replies = [calls("clear_cart", { user_request: "start over" }), says("Your cart is unchanged.")];
    await chat(u, "Don't start over");
    expect(await viewCart(db, u)).toEqual(before);

    gemini.replies = [calls("clear_cart", {}), says("Your cart is empty.")];
    await chat(u, "Clear the cart please");
    expect(await viewCart(db, u)).toMatchObject({ items: [], active_limits: { max_total: 400 } });
  });

  it("starting over with \"don't add peanuts\" reaches the model with an empty cart and the new allergy", async () => {
    const u = await makeUser({ diet: "veg", city: "Bengaluru" });
    await addToCart(db, u, { dish_id: dish.id, max_total: 400 });
    gemini.replies = [says("Fresh start, no peanuts. What would you like?")];
    await chat(u, "I want to start over, don't add peanuts");
    expect(await viewCart(db, u)).toMatchObject({ items: [], active_limits: { max_total: null, blocked_allergens: ["peanut"] } });
    expect(JSON.stringify(gemini.prompt)).toContain("Allergies: peanut");
  });
});
