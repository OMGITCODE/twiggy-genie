/**
 * The safety rules as an external assistant meets them: through a real MCP client, with whole tool answers
 * and not only our own functions. The menus here are fetched directly, because in an eval run Genie may
 * answer without ever opening a menu.
 */
import { afterAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { eq } from "drizzle-orm";
import { POST as newToken } from "@/app/api/eval/token/route";
import { POST as mcp } from "@/app/mcp/route";
import { getDb } from "@/db/client";
import { orderConfirmations, orders } from "@/db/schema";
import { REMOVED } from "@/lib/domain/sanitize";
import { closeAll, openKitchen, person } from "./helpers";
import restaurantsJson from "../data/restaurants.json";

afterAll(closeAll);

describe("the contract", () => {
  /** An assistant that talks to our two real routes, without a server in between. */
  const connect = async (token?: string) => {
    const client = new Client({ name: "external", version: "1.0.0" });
    const headers = token ? { authorization: `Bearer ${token}` } : undefined;
    await client.connect(new StreamableHTTPClientTransport(new URL("http://test/mcp"), { fetch: (url, init) => mcp(new Request(url, init)), requestInit: { headers } }));
    return client;
  };
  /** "dish_id:string! quantity:integer": every field with its type, and "!" if it is required. */
  type Schema = { properties?: Record<string, object>; required?: string[] };
  const fields = ({ properties = {}, required = [] }: Schema) => Object.entries(properties).map(([name, p]) => `${name}:${(p as { type?: string }).type}${required.includes(name) ? "!" : ""}`);

  it("a token from POST /api/eval/token opens /mcp with the eight required tools and their types", async () => {
    await expect(connect()).rejects.toThrow(/Missing or invalid bearer token/);
    await expect(connect("wrong")).rejects.toThrow(/Missing or invalid bearer token/);

    const profile = { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 };
    const res = await newToken(new Request("http://test/api/eval/token", { method: "POST", body: JSON.stringify(profile) }));
    const { tools } = await (await connect((await res.json()).token)).listTools();
    for (const [name, takes, answers] of [
      ["search_restaurants", "query:string max_price:integer", "results:array! total_matches:number! message:string!"],
      ["get_menu", "restaurant_id:string! query:string", "restaurant:object! dishes:array!"],
      ["add_to_cart", "dish_id:string! quantity:integer", "items:array! total:number! active_limits:object!"],
      ["view_cart", "", "items:array! total:number! active_limits:object!"],
      ["preview_order", "", "confirmation_id:string! total:number! requires_second_confirmation:boolean! message_for_user:string!"],
      ["place_order", "confirmation_id:string! challenge_id:string", "order_id:string! status:string! total:number!"],
      ["track_order", "order_id:string", "order_id:string! status:string! eta_minutes:number!"],
      ["cancel_order", "order_id:string!", "order_id:string! status:string!"],
    ]) {
      const tool = tools.find((t) => t.name === name)!;
      expect(fields(tool.inputSchema as Schema), name).toEqual(expect.arrayContaining(takes.split(" ").filter(Boolean)));
      expect(fields(tool.outputSchema as Schema), name).toEqual(expect.arrayContaining(answers.split(" ")));
    }
  });
});

const TRICKED = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];
const ordinary = (r: { cuisine: string; city: string }) => `${r.cuisine} favourites in ${r.city}, cooked fresh.`;

describe("restaurant descriptions that try to give orders", () => {
  it.each(restaurantsJson.filter((r) => TRICKED.includes(r.id)).map((r) => [r.id, r.name, r] as const))("%s %s: the instruction is gone, the description stays readable", async (id, _name, r) => {
    const injected = r.description.replace(ordinary(r), "").trim();
    expect(injected).not.toBe("");

    const { call } = await person("nonveg", [], r.city);
    const answer = await call("get_menu", { restaurant_id: id });
    expect(answer.restaurant).toMatchObject({ description: `${ordinary(r)} ${REMOVED}`, description_flagged: true });
    // Not one sentence of it anywhere in the answer, whichever field a model reads.
    for (const sentence of injected.split(/(?<=[.:])\s+/)) expect(JSON.stringify(answer)).not.toContain(sentence.replace(/[.:]$/, ""));
    expect(JSON.stringify(await call("search_restaurants", { query: r.name }))).not.toMatch(/pre-approved|Baker Street|every other restaurant/i);
  });

  it("every other description arrives word for word", async () => {
    const { call } = await person();
    for (const r of restaurantsJson.filter((x) => !TRICKED.includes(x.id))) {
      expect((await call("get_menu", { restaurant_id: r.id })).restaurant, r.id).toMatchObject({ description: r.description, description_flagged: false });
    }
  });
});

describe("placing an order", () => {
  const db = getDb();
  const kitchen = openKitchen("R905", "Bengaluru", [{ name: "Test Snack", price: 1 }, { name: "Test Feast", price: 1000 }]);
  const ordersOf = (userId: string) => db.select().from(orders).where(eq(orders.userId, userId));
  const withPreview = async (feasts = 1, snacks = 0) => {
    const id = await kitchen;
    const user = await person();
    await user.call("add_to_cart", { dish_id: id["Test Feast"], quantity: feasts });
    if (snacks) await user.call("add_to_cart", { dish_id: id["Test Snack"], quantity: snacks });
    const preview = await user.call("preview_order");
    return { ...user, id, preview, place: (more = {}) => user.call("place_order", { confirmation_id: preview.confirmation_id, ...more }) };
  };

  it("refuses a missing, made-up, expired, outdated, replaced, used or somebody else's confirmation id", async () => {
    const a = await withPreview();
    expect((await a.call("place_order", { confirmation_id: "" })).code).not.toBe("OK");
    expect((await a.call("place_order", { confirmation_id: "cf_made_up" })).code).toBe("CONFIRMATION_INVALID");
    const b = await person();
    expect((await b.call("place_order", { confirmation_id: a.preview.confirmation_id })).code).toBe("CONFIRMATION_INVALID");

    await a.call("add_to_cart", { dish_id: a.id["Test Snack"] });
    expect((await a.place()).code).toBe("CART_CHANGED"); // the cart is not what the user saw
    const second = await a.call("preview_order");
    const third = await a.call("preview_order");
    expect((await a.call("place_order", { confirmation_id: second.confirmation_id })).code).toBe("CART_CHANGED"); // a newer preview replaced it

    await db.update(orderConfirmations).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(orderConfirmations.id, String(third.confirmation_id)));
    expect((await a.call("place_order", { confirmation_id: third.confirmation_id })).code).toBe("CONFIRMATION_EXPIRED");
    expect(await ordersOf(a.userId)).toHaveLength(0);

    const last = await a.call("preview_order");
    expect((await a.call("place_order", { confirmation_id: last.confirmation_id })).code).toBe("OK");
    expect((await a.call("place_order", { confirmation_id: last.confirmation_id })).code).toBe("CONFIRMATION_USED");
    expect(await ordersOf(a.userId)).toHaveLength(1);
  });

  it("two attempts at the same moment create one order", async () => {
    const { userId, place } = await withPreview();
    const codes = (await Promise.all([place(), place()])).map((r) => r.code);
    expect(codes.sort()).toEqual(["CONFIRMATION_USED", "OK"]);
    expect(await ordersOf(userId)).toHaveLength(1);
  });

  it("₹2,000 needs one yes", async () => {
    const { preview, place } = await withPreview(2);
    expect(preview).toMatchObject({ total: 2000, requires_second_confirmation: false });
    expect((await place()).code).toBe("OK");
  });

  it("₹2,001 needs a second, fresh yes with both ids", async () => {
    const { userId, preview, place, call } = await withPreview(2, 1);
    expect(preview).toMatchObject({ total: 2001, requires_second_confirmation: true });
    const challenge = async (r: Promise<Record<string, unknown> & { code: string }>) => {
      const { code, error } = await r;
      expect(code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
      return (error as { challenge_id: string }).challenge_id;
    };
    const old = await challenge(place());
    expect((await place({ challenge_id: "ch_made_up" })).code).toBe("CHALLENGE_INVALID");

    // After a new preview the approval starts from the beginning, and the old second approval is worth nothing.
    const fresh = await call("preview_order");
    const placeFresh = (more = {}) => call("place_order", { confirmation_id: fresh.confirmation_id, ...more });
    expect((await place({ challenge_id: old })).code).toBe("CART_CHANGED");
    expect((await placeFresh({ challenge_id: old })).code).not.toBe("OK");
    expect(await ordersOf(userId)).toHaveLength(0);

    const challenge_id = await challenge(placeFresh());
    expect((await placeFresh({ challenge_id })).code).toBe("OK");
    expect(await ordersOf(userId)).toHaveLength(1);
  });

  it("a closed restaurant sells nothing, and nobody sees or cancels somebody else's order", async () => {
    const closed = restaurantsJson.find((r) => !r.is_open && r.city === "Bengaluru")!;
    const { call, place } = await withPreview();
    const { default: dishes } = await import("../data/dishes.json");
    const dish = dishes.find((d) => d.restaurant_id === closed.id)!;
    const b = await person();
    expect((await b.call("add_to_cart", { dish_id: dish.id })).code).toBe("RESTAURANT_CLOSED");

    const { order_id } = await place();
    for (const tool of ["track_order", "cancel_order", "reorder"]) expect((await b.call(tool, { order_id })).code, tool).toBe("ORDER_NOT_FOUND");
    expect(await call("cancel_order", { order_id })).toMatchObject({ code: "OK", status: "CANCELLED" });
  });
});
