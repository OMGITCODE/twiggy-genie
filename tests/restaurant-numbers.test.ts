/**
 * "Spice House 6" is not "Spice House 64". A number in a name must be the same number, a word may still be the
 * beginning of a word, and a restaurant that doesn't exist gets suggestions that do nothing by themselves.
 */
import { afterAll, describe, expect, it } from "vitest";
import { matchScore, queryTokens } from "@/lib/domain/text";
import { closeAll, openKitchen, person } from "./helpers";
import restaurantsJson from "../data/restaurants.json";

afterAll(closeAll);

type Found = { total_matches: number; results: { name: string }[]; no_match?: { did_you_mean: string[] } };
const search = async (city: string, query: string) => (await (await person("nonveg", [], city)).call("search_restaurants", { query })) as unknown as Found;

describe("a restaurant that doesn't exist", () => {
  it.each([
    ["Hyderabad", "Spice House 6", "Spice House 64"],
    ["Hyderabad", "Spice House 9", "Spice House 94"],
    ["Hyderabad", "Tiffin Hub 1", "Tiffin Hub 10"],
    ["Bengaluru", "Chaat House 4", "Chaat House 49"],
    ["Chennai", "Chaat House 4", "Chaat House 48"],
  ])("%s, %s: %s is suggested, not opened", async (city, query, lookalike) => {
    const { total_matches, results, no_match } = await search(city, query);
    expect({ total_matches, results }).toEqual({ total_matches: 0, results: [] });
    const suggested = no_match!.did_you_mean;
    expect(suggested).toContain(lookalike);
    expect(suggested.length).toBeLessThanOrEqual(3);
    const inCity = restaurantsJson.filter((r) => r.city === city).map((r) => r.name);
    expect(inCity).toEqual(expect.arrayContaining(suggested));
  });

  it("a suggestion holds no id to order from, and changes neither the cart nor the orders", async () => {
    const { call } = await person("nonveg", [], "Hyderabad");
    const before = await call("view_cart");
    const found = await call("search_restaurants", { query: "Spice House 6" });
    expect(JSON.stringify(found)).not.toMatch(/\b[RD]\d{3}/);
    expect(found.message).toMatch(/never open it, add from it or order from it until they choose it/);
    expect(await call("view_cart")).toEqual(before);
    expect((await call("get_past_orders")).orders).toEqual([]);
  });
});

describe("what still has to be found", () => {
  it.each([["Hyderabad", "Spice House 64"], ["Bengaluru", "Dosa Junction 7"], ["Hyderabad", "spice house 94"]])("%s, %s", async (city, query) => {
    const { results } = await search(city, query);
    expect(results.map((r) => r.name.toLowerCase())).toEqual([query.toLowerCase()]);
  });

  it("the beginning of a word: \"Spice House\", \"dessert\", \"biryani exp\"", async () => {
    expect((await search("Hyderabad", "Spice House")).results.map((r) => r.name).sort()).toEqual(["Spice House 64", "Spice House 94"]);
    expect((await search("Bengaluru", "dessert")).total_matches).toBeGreaterThan(0);
    expect((await search("Bengaluru", "biryani exp")).results.map((r) => r.name)).toContain("Biryani Express 31");
  });

  it("\"Chicken 65\" as a dish, but not \"Chicken 6\"", async () => {
    await openKitchen("R904", "Chennai", [{ name: "Chicken 65", price: 150, vegType: "nonveg" }, { name: "Chicken 65 (Large)", price: 250, vegType: "nonveg" }]);
    expect((await search("Chennai", "chicken 65")).results).toMatchObject([{ name: "Test Kitchen R904", top_dishes: [{ name: "Chicken 65" }, { name: "Chicken 65 (Large)" }] }]);
    expect((await search("Chennai", "chicken 6")).total_matches).toBe(0);
  });

  it.each([
    ["Spice House 64", "spice house 64", 3], // the words one after the other
    ["Spice House 64", "house 64 spice", 2], // every word somewhere
    ["Spice House 64", "spice house 6", 0],
    ["House 6 Spice 64", "spice 6", 2], // both are there, but "Spice 64" is not the phrase "spice 6"
    ["Chicken 65", "chicken 65", 3],
    ["Desserts", "dessert", 3],
  ])("score of %s for \"%s\": %i", (name, query, score) => expect(matchScore(name, queryTokens(query))).toBe(score));
});
