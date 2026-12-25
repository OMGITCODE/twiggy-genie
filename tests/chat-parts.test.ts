/** Which menu on the chat page can be tapped: only the newest one, and only while no decision is waiting. */
import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import { decisionsOf, groupParts, menusOf, needsSecondYes, openMenu, type ToolPart } from "@/lib/client/chat-parts";
import { dishKind } from "@/lib/client/dish-kinds";
import dishes from "../data/dishes.json";

const tool = (toolName: string, id: string, output: object): ToolPart => ({ type: "dynamic-tool", toolName, toolCallId: id, state: "output-available", input: {}, output });
const dish = (id: string, name = "Masala Dosa") => ({ dish_id: id, name, price: 286, veg_type: "veg", spice_level: 2, eta_minutes: 38, rating: 4.5 });
const search = (id: string, ...ids: string[]) => tool("search_restaurants", id, { results: ids.length ? [{ name: "Dosa Corner", top_dishes: ids.map((d) => dish(d)) }] : [] });
const preview = (id: string) => tool("preview_order", id, { confirmation_id: "cf_1", total: 286 });
const placed = (id: string) => tool("place_order", id, { order_id: "ord_1", total: 286 });
const secondYes = (id: string) => tool("place_order", id, { error: { code: "HIGH_VALUE_CONFIRMATION_REQUIRED", message: "…", amount: 2001 } });
const refused = (id: string) => tool("place_order", id, { error: { code: "CONFIRMATION_EXPIRED", message: "…" } });
const words = (text: string) => ({ type: "text" as const, text });

const genie = (...parts: UIMessage["parts"]): UIMessage => ({ id: `g${parts.length}`, role: "assistant", parts });
const user = (text: string): UIMessage => ({ id: text, role: "user", parts: [words(text)] });

describe("the menu that can be tapped", () => {
  it("is the one in Genie's newest reply, and the older ones close", () => {
    const first = [user("dosa"), genie(search("s1", "D1"), words("Here."))];
    expect(openMenu(first, true)).toBe("s1");
    expect(openMenu([...first, user("biryani")], true)).toBeUndefined();
    expect(openMenu([...first, user("biryani"), genie(search("s2", "D2"))], true)).toBe("s2");
    expect(openMenu([...first, user("thanks"), genie(words("You're welcome."))], true)).toBeUndefined();
  });

  it("is the last one when a reply has several", () => {
    expect(openMenu([genie(search("s1", "D1"), words("Or these:"), search("s2", "D2"))], true)).toBe("s2");
    expect(openMenu([genie(search("s1", "D1"), search("s2"))], true)).toBe("s1"); // the second search found nothing
    expect(openMenu([genie(tool("get_menu", "m1", { restaurant: { name: "Dosa Corner" }, dishes: [dish("D1")] }))], true)).toBe("m1");
  });

  it("stays closed while Genie is busy or after an error", () => {
    expect(openMenu([user("dosa"), genie(search("s1", "D1"))], false)).toBeUndefined();
    expect(openMenu([], true)).toBeUndefined();
  });

  it("stays closed while a bill or the ₹2,000 check waits for an answer", () => {
    expect(openMenu([genie(search("s1", "D1"), preview("p1"))], true)).toBeUndefined();
    expect(openMenu([genie(preview("p1"), search("s1", "D1"))], true)).toBeUndefined();
    expect(openMenu([genie(search("s1", "D1"), secondYes("o1"))], true)).toBeUndefined();
  });

  it("closes with an order, and a new search opens a new one", () => {
    expect(openMenu([genie(search("s1", "D1"), placed("o1"))], true)).toBeUndefined();
    expect(openMenu([genie(placed("o1"), search("s2", "D2"))], true)).toBe("s2");
    expect(openMenu([genie(placed("o1")), user("a dessert"), genie(search("s2", "D2"))], true)).toBe("s2");
    expect(openMenu([genie(refused("o1"), search("s2", "D2"))], true)).toBe("s2"); // nothing waits after a refusal
  });
});

describe("a reply in pieces", () => {
  it("two searches in a row: the newest price counts, and a dish of the first one is not in the newest menu", () => {
    // From the review: D1 cost ₹270 in the first search and ₹250 in the second, D2 was only in the first.
    const at = (id: string, price: number) => ({ ...dish(id), price });
    const first = tool("search_restaurants", "s1", { results: [{ name: "Dosa Corner", top_dishes: [at("D1", 270), at("D2", 380)] }] });
    const second = tool("search_restaurants", "s2", { results: [{ name: "Dosa Corner", top_dishes: [at("D1", 250)] }] });
    const menus = menusOf([first, second]);
    expect(menus.map((m) => [m.id, ...m.dishes.map((d) => `${d.dish_id} ₹${d.price}`)])).toEqual([["s1", "D2 ₹380"], ["s2", "D1 ₹250"]]);
    expect(openMenu([genie(first, second)], true)).toBe("s2"); // so only D1 for ₹250 can be tapped
  });

  it("an empty or failed answer makes no menu, and one that is wholly repeated later disappears", () => {
    expect(menusOf([search("s1"), refused("o1"), search("s2", "D1"), search("s3", "D2", "D1")]).map((m) => m.id)).toEqual(["s3"]);
    expect(menusOf([search("s1", "D1"), search("s2")]).map((m) => m.id)).toEqual(["s1"]);
    expect(menusOf([preview("p1")])).toEqual([]);
  });

  it("the ₹2,000 check is not a refusal, every other error is", () => {
    expect([secondYes("a"), refused("b"), placed("c")].map(needsSecondYes)).toEqual([true, false, false]);
  });

  it("shows only the last bill of a reply, and no card for a refused order", () => {
    expect(decisionsOf([preview("p1"), preview("p2"), refused("o1")]).map((p) => p.toolCallId)).toEqual(["p2"]);
    expect(decisionsOf([preview("p1"), secondYes("o1")]).map((p) => p.toolCallId)).toEqual(["p1", "o1"]);
  });

  it("keeps the reading order", () => {
    const groups = groupParts([search("s1", "D1"), search("s2", "D2", "D1"), words("Here."), preview("p1")]);
    expect(groups.map((g) => ("tools" in g ? g.tools.length : g.text))).toEqual([2, "Here.", 1]);
  });
});

it("every dish of the dataset has a picture, and an unknown dish has none", () => {
  expect([...new Set(dishes.map((d) => d.name))].filter((name) => !dishKind(name))).toEqual([]);
  expect([dishKind("Veg Thali (Coastal)"), dishKind("Masala Dosa (Large)"), dishKind("Egg Biryani")]).toEqual(["thali", "roll", "bowl"]);
  expect([dishKind("Masala Pizza"), dishKind("constructor"), dishKind("")]).toEqual([undefined, undefined, undefined]);
});
