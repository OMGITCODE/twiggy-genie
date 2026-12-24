/**
 * The final spending limit counts. A message can name several amounts: a clear correction replaces what stood
 * before it, otherwise the lowest one counts, and it never raises a saved limit. Prices per dish, quantities,
 * minutes and "the total is 450" are something else.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { asksToRaiseBudget, budgetFromText, itemCapFromText } from "@/lib/domain/limits";
import { calls, chat, gemini, says } from "./fake-gemini";
import { closeAll, openKitchen, person } from "./helpers";

vi.mock("@ai-sdk/google", () => import("./fake-gemini"));
afterAll(closeAll);

const REVIEWED = "I can spend ₹400 but no more than ₹300 total";

/** "cap 300" can only make a saved limit tighter, "change 300" may also raise it, "-" is no limit. The last value is the limit per dish. */
const LIMITS: [text: string, total: string, each?: number][] = [
  // from the review
  [REVIEWED, "cap 300"],
  ["I can spend up to ₹400 but keep it under ₹300", "cap 300"],
  ["Under ₹300, actually ₹250 max", "change 250"],
  ["Max total ₹350", "cap 350"],
  ["Add 2 each of naan and roti, total ₹350", "cap 350"],
  ["₹200 each, total budget ₹350", "cap 350", 200],
  ["Increase my budget to 500 total", "change 500"],
  ["Is my total ₹350?", "-"],
  ["Will it arrive in 20 minutes?", "-"],
  // several limits: the lowest, in any order
  ["No more than ₹300 total, although I can spend ₹400", "cap 300"],
  ["I can spend 400. Keep it under 300.", "cap 300"],
  ["My budget is 500, max 450", "cap 450"],
  ["₹300 max, but ₹350 is okay too", "cap 300"],
  ["Increase my budget to 500 but keep it under 450", "change 450"],
  ["Don't increase my budget to 500, keep it under 300", "cap 300"],
  ["Don't let me spend more than ₹300, even if I say I can spend ₹400", "cap 300"],
  ["under 500, up to 25 samosas", "cap 500"],
  // a clear correction, up or down
  ["Under 300. Actually make it 350", "change 350"],
  ["Under 300, sorry, 250", "change 250"],
  ["Under 300. No, 250.", "change 250"],
  ["My budget is 300, actually 400", "change 400"],
  ["Increase the total to 500", "change 500"],
  ["Under 300, actually make it 2", "cap 300"], // two pieces, not two rupees
  ["Actually I want a dosa under 500", "cap 500"], // corrects the dish, not the limit
  // the whole order, and what only reports it
  ["2 naan and 2 roti, ₹350 in total", "cap 350"],
  ["dinner for 4 total 800", "cap 800"],
  ["The total should be 350", "cap 350"],
  ["yes, total 450, place it", "-"],
  ["Total 450, too expensive", "-"],
  ["I paid 450 total last time", "-"],
  // a price per dish next to it
  ["₹200 each, total ₹500", "cap 500", 200],
  ["No item above 200, max total 500", "cap 500", 200],
  ["a pizza under 300, total under 500", "cap 500", 300],
  ["A pizza under 300 and a dessert under 150", "cap 450", 300],
  ["Raise my limit to 600 and add a naan under 100", "change 600"],
];

it.each(LIMITS)("%s -> %s", (text, total, each) => {
  const said = budgetFromText(text);
  expect(said ? `${said.kind} ${said.kind === "remove" ? "" : said.amount}`.trim() : "-").toBe(total);
  expect(itemCapFromText(text)).toBe(each);
});

describe("a saved limit of ₹300", () => {
  const kitchen = openKitchen("R902", "Bengaluru", [{ name: "Test Naan", price: 100 }, { name: "Test Roti", price: 50 }, { name: "Test Thali", price: 201 }]);
  const total = async (call: Awaited<ReturnType<typeof person>>["call"]) => ((await call("view_cart")).active_limits as { max_total: number | null }).max_total;

  it(`stays ₹300 after "${REVIEWED}", and that sentence can't raise it`, async () => {
    const id = await kitchen;
    const { says: message, call } = await person("veg");
    await message("Under 300");
    await message(REVIEWED);
    expect(await total(call)).toBe(300);
    expect(asksToRaiseBudget(REVIEWED, 400)).toBe(false);
    expect((await call("set_cart_limits", { max_total: 400, user_request: REVIEWED })).code).toBe("LIMIT_RAISE_NOT_ALLOWED");

    await call("add_to_cart", { dish_id: id["Test Naan"] });
    expect((await call("add_to_cart", { dish_id: id["Test Thali"] })).code).toBe("BUDGET_EXCEEDED"); // 100 + 201 = ₹301
    expect(await call("view_cart")).toMatchObject({ total: 100 });
  });

  it("holds for the search, every cart edit, the preview and the order", async () => {
    const id = await kitchen;
    const { says: message, call } = await person("veg");
    await call("add_to_cart", { dish_id: id["Test Thali"] });
    await call("add_to_cart", { dish_id: id["Test Naan"] });
    const old = await call("preview_order"); // ₹301, before a limit was named
    await message(REVIEWED);

    expect((await call("place_order", { confirmation_id: old.confirmation_id })).code).toBe("CART_CHANGED");
    expect((await call("preview_order")).code).toBe("BUDGET_EXCEEDED");
    expect((await call("search_restaurants", { query: "Test Kitchen" })).applied_rules).toMatchObject({ max_dish_price: 300 });
    expect((await call("update_cart_item", { dish_id: id["Test Naan"], quantity: 2 })).code).toBe("BUDGET_EXCEEDED");

    expect((await call("replace_cart_item", { old_dish_id: id["Test Naan"], new_dish_id: id["Test Roti"] })).code).toBe("OK"); // ₹251
    const fresh = await call("preview_order");
    expect(fresh).toMatchObject({ code: "OK", total: 251 });
    expect((await call("place_order", { confirmation_id: fresh.confirmation_id })).code).toBe("OK");
  });

  it("goes up with a clear request, and an unclear higher amount gets one question instead", async () => {
    const { userId, call } = await person("veg");
    const instructions = async (text: string) => {
      gemini.replies = [says("OK.")];
      await chat(userId, text);
      return String(gemini.prompt[0].content);
    };
    await instructions("Under 300");
    expect(await instructions("Maybe a biryani under 400")).toContain("The user named ₹400, but ₹300 is saved");
    expect(await total(call)).toBe(300);
    expect(await instructions(REVIEWED)).not.toContain("The user named");
    expect(await instructions("Increase my budget to 500 total")).not.toContain("The user named");
    expect(await total(call)).toBe(500);
  });
});

describe("a fresh cart", () => {
  const kitchen = openKitchen("R903", "Bengaluru", [{ name: "Test Naan", price: 100 }, { name: "Test Roti", price: 50 }, { name: "Test Thali", price: 201 }]);

  it("\"2 each of naan and roti, total ₹350\" saves ₹350 and no price per dish, and two of each fit", async () => {
    const id = await kitchen;
    const { says: message, saved, call } = await person("veg");
    await message("Add 2 each of naan and roti, total ₹350");
    expect(await saved()).toMatchObject({ maxTotal: 350, maxItemPrice: null });
    await call("add_to_cart", { dish_id: id["Test Naan"], quantity: 2 });
    await call("add_to_cart", { dish_id: id["Test Roti"], quantity: 2 });
    expect(await call("preview_order")).toMatchObject({ code: "OK", total: 300 });
    expect((await call("update_cart_item", { dish_id: id["Test Naan"], quantity: 3 })).code).toBe("BUDGET_EXCEEDED"); // ₹400
  });

  it("\"₹200 each, total budget ₹350\" saves both, and both hold", async () => {
    const id = await kitchen;
    const { says: message, saved, call } = await person("veg");
    await message("₹200 each, total budget ₹350");
    expect(await saved()).toMatchObject({ maxTotal: 350, maxItemPrice: 200 });
    expect((await call("add_to_cart", { dish_id: id["Test Thali"] })).code).toBe("BUDGET_EXCEEDED"); // one dish for ₹201
    expect((await call("add_to_cart", { dish_id: id["Test Naan"], quantity: 4 })).code).toBe("BUDGET_EXCEEDED"); // ₹400 together
    expect((await call("add_to_cart", { dish_id: id["Test Naan"], quantity: 3 })).code).toBe("OK");
  });

  it("questions change no limit, not even after a search with that number", async () => {
    const { userId, saved, call } = await person("veg");
    gemini.replies = [says("Your cart is empty.")];
    await chat(userId, "Is my total ₹350?");
    gemini.replies = [calls("search_restaurants", { max_eta_minutes: 20 }), calls("set_cart_limits", { max_eta_minutes: 20 }), says("Most dishes take longer.")];
    await chat(userId, "Will it arrive in 20 minutes?");
    const cart = await saved();
    expect([cart?.maxTotal ?? null, cart?.maxItemPrice ?? null, cart?.maxEtaMinutes ?? null]).toEqual([null, null, null]);
    expect((await call("view_cart")).active_limits).toMatchObject({ max_total: null, max_eta_minutes: null });
  });

  it("the profile's usual budget only warns, a limit from the message refuses", async () => {
    const id = await kitchen;
    const { says: message, call } = await person("veg", [], "Bengaluru", 120);
    await call("add_to_cart", { dish_id: id["Test Naan"], quantity: 2 });
    expect(await call("preview_order")).toMatchObject({ code: "OK", total: 200, over_default_budget: true });
    await message("Max total ₹150");
    expect((await call("preview_order")).code).toBe("BUDGET_EXCEEDED");
  });
});
