/** What an opened tool shows in the chat: useful facts, and never an id, a token or contact details. */
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { getDb } from "@/db/client";
import { profiles } from "@/db/schema";
import { ALLERGENS, CUISINES, DIETS, traceOf } from "@/lib/client/trace";
import * as server from "@/lib/domain/diet";
import restaurants from "../data/restaurants.json";
import { closeAll, openKitchen, person } from "./helpers";

afterAll(closeAll);

const shown = (call: Parameters<typeof traceOf>[0]) => {
  const { sent, answered } = traceOf(call);
  const text = (lines: typeof sent) => lines.map((l) => (l.label ? `${l.label}: ${l.text}` : l.text));
  return { sent: text(sent), answered: text(answered) };
};

const ADDRESS = "Flat 12, 4th Cross, Indiranagar";
const SECRETS = ["cf_mockSecret1", "chl_mockSecret2", "ord_mockSecret3", "tok-9f8e7d", "asha@example.com", "+91 98765 43210", ADDRESS, "R001", "D0008"];
const preview = {
  confirmation_id: "cf_mockSecret1", cart_version: 2, restaurant_id: "R001", restaurant_name: "Dosa Corner",
  items: [{ dish_id: "D0008", name: "Masala Dosa (Regular)", unit_price: 286, quantity: 2 }], total: 572, eta_minutes: 38,
  delivery_address: ADDRESS, warnings: [`Delivery to ${ADDRESS}, call +91 98765 43210.`],
  message_for_user: "Say yes to cf_mockSecret1 (asha@example.com)",
  customer: { email: "asha@example.com", phone: "+91 98765 43210", addresses: [{ address: ADDRESS, token: "tok-9f8e7d" }] },
};

describe("the summary of a tool call", () => {
  it("a bill: the dishes, the price and the time, without ids or the address", () => {
    const before = structuredClone(preview);
    const { sent, answered } = shown({ input: { confirmation_id: "cf_mockSecret1", quantity: 2 }, output: preview });
    expect(sent).toEqual(["quantity: 2"]);
    expect(answered).toEqual(["restaurant: Dosa Corner", "2 × Masala Dosa (Regular) · ₹572", "total: ₹572", "arrives in: 38 min"]);
    expect(preview).toEqual(before); // only the screen gets a summary, the result itself is untouched
  });

  it("a refusal: its safe code and amount, not its message", () => {
    const output = { error: { code: "HIGH_VALUE_CONFIRMATION_REQUIRED", message: `Send chl_mockSecret2 for ${ADDRESS}`, amount: 2001, challenge_id: "chl_mockSecret2", details: [{ order_id: "ord_mockSecret3" }] } };
    expect(shown({ input: { confirmation_id: "cf_mockSecret1" }, output })).toEqual({
      sent: ["Only details that are left out here."],
      answered: ["code: HIGH_VALUE_CONFIRMATION_REQUIRED", "amount: ₹2,001"],
    });
    expect(shown({ output: { error: { code: "ord_mockSecret3 failed" } } }).answered).toEqual(["code: (hidden)"]);
  });

  it("a search text is never shown, whatever Genie wrote into it", () => {
    // From the review: this address stands in no other field of the call, so nothing marks it as private.
    const query = "dosa near 42 Sample Road, Test Colony";
    const output = { no_match: { code: "NO_MATCHING_RESTAURANT", query, did_you_mean: ["Dosa Corner"] }, results: [], message: `Nothing for ${query}` };
    expect(shown({ input: { query, max_price: 300 }, output })).toEqual({
      sent: ["search words: (hidden)", "price up to: ₹300"],
      answered: ["code: NO_MATCHING_RESTAURANT", "search words: (hidden)", "did you mean: Dosa Corner"],
    });
  });

  it("an address in any other field Genie can fill is hidden too, also in a list or with a real value next to it", () => {
    const address = "42 Sample Road, Test Colony";
    const keys = [
      "query", "cuisine", "diet", "quantity", "max_price", "max_item_price", "max_dish_price", "max_total", "max_eta_minutes", "min_rating", "min_spice", "max_spice",
      "extra_allergens", "blocked_allergens", "status", "code", "user_request", "dish_id", "restaurant_name", "did_you_mean", "name", "items", "restaurant", "error",
    ];
    for (const key of keys) {
      for (const value of [address, [address], ["peanut", address], { name: address }, [{ name: address, quantity: 1 }]]) {
        const { sent } = shown({ input: { [key]: value } });
        expect(sent.join().match(/42|Sample|Road|Test|Colony/), `${key}: ${sent}`).toBeNull();
      }
    }
    expect(shown({ input: { cuisine: "South Indian", diet: "jain", extra_allergens: ["peanut", "tree_nut"] } }).sent).toEqual(["cuisine: South Indian", "diet: jain", "allergens to avoid: peanut, tree nut"]);
  });

  it("the fixed lists are the ones of the server and the dataset", () => {
    expect([DIETS, ALLERGENS]).toEqual([server.DIETS, server.ALLERGENS]);
    expect([...CUISINES].sort()).toEqual([...new Set(restaurants.map((r) => r.cuisine))].sort());
  });

  it("a name in an answer never repeats an id or contact details", () => {
    const texts = [`Dosa at ${ADDRESS}`, "Dosa for asha@example.com", "Dosa +91 98765 43210", "Dosa ord_mockSecret3", "Dosa tok-9f8e7d", "Dosa cf_mockSecret1"];
    for (const name of texts) {
      const all = JSON.stringify(traceOf({ output: { ...preview, restaurant_name: name, items: [{ name, quantity: 1, unit_price: 5 }] } }));
      expect(SECRETS.filter((s) => all.includes(s)), all).toEqual([]);
      expect(all).toContain("(hidden)");
    }
  });

  it("nothing sent, no answer yet, and fields nobody has approved", () => {
    expect(shown({ input: {} })).toEqual({ sent: [], answered: [] });
    expect(shown({ input: { new_field: "x", constructor: "y" }, output: "plain text with asha@example.com" })).toEqual({
      sent: ["Only details that are left out here."],
      answered: ["Only details that are left out here."],
    });
  });

  it("the real answers of the server, from the search to a cancelled order above ₹2,000", async () => {
    const menu = await openKitchen("R9711", "Bengaluru", [{ name: "Festival Thali", price: 1250 }]);
    const user = await person("veg", ["peanut"], "Bengaluru", 500);
    await getDb().update(profiles).set({ address: ADDRESS }).where(eq(profiles.userId, user.userId));
    const seen: string[] = [];
    const ids: string[] = [];
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const output = await user.call(name, args);
      const { sent, answered } = shown({ input: args, output });
      seen.push(...sent, ...answered);
      JSON.stringify({ args, output }, (key, value) => {
        if (/_id$/.test(key) && typeof value === "string") ids.push(value);
        return value;
      });
      return output;
    };
    await call("search_restaurants", { query: "dosa", max_price: 300 });
    await call("get_menu", { restaurant_id: "R9711" });
    await call("add_to_cart", { dish_id: menu["Festival Thali"], quantity: 2 });
    await call("view_cart");
    const bill = await call("preview_order");
    expect(bill.delivery_address).toBe(ADDRESS); // the bill still has it
    const { error } = await call("place_order", { confirmation_id: bill.confirmation_id });
    const order = await call("place_order", { confirmation_id: bill.confirmation_id, challenge_id: (error as { challenge_id: string }).challenge_id });
    await call("track_order", { order_id: order.order_id });
    await call("cancel_order", { order_id: order.order_id });

    const all = seen.join("\n");
    expect(new Set(ids).size).toBeGreaterThan(5);
    expect([...ids, ADDRESS, "Indiranagar"].filter((secret) => all.includes(secret))).toEqual([]);
    expect(seen).toEqual(expect.arrayContaining(["search words: (hidden)", "price up to: ₹300", "2 × Festival Thali · ₹2,500", "code: HIGH_VALUE_CONFIRMATION_REQUIRED", "amount: ₹2,500", "status: CANCELLED"]));
  });
});
