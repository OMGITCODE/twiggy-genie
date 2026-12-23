/**
 * Limits stated together with a cart change ("add a dosa, I have only ₹300").
 * They are saved under the same cart lock as the change, AFTER the retry and
 * stale-version checks, and the version goes up once per successful change.
 *
 * The bug this guards against: the limits used to be saved in their own
 * transaction first, which bumped the version, so a request carrying the
 * correct expected_cart_version refused itself with CART_CHANGED.
 */
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db/client";
import { AppError } from "@/lib/errors";
import { addToCart, tightenCartLimits, viewCart } from "@/lib/services/cart";
import { searchCaps } from "@/lib/genie/agent";
import { previewOrder } from "@/lib/services/checkout";
import { makeUser } from "./helpers";

const db = getDb();
afterAll(() => closeDb());

const DOSA_286 = "D0008"; // Masala Dosa (Regular), ₹286, no allergens, R001 Bengaluru
const MYSORE_343 = "D0001"; // Mysore Masala Dosa, ₹343, no allergens
const LEMON_RICE_PEANUT = "D0010"; // Lemon Rice (Regular), ₹228, contains peanut

async function code(p: Promise<unknown>) {
  try {
    await p;
    return "OK";
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
}
const newUser = () => makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });

describe("inline limits with expected_cart_version", () => {
  it("valid version + a new spending cap succeeds, and the version goes up by exactly one", async () => {
    const u = await newUser();
    const v = (await viewCart(db, u)).cart_version;
    const cart = await addToCart(db, u, { dish_id: DOSA_286, expected_cart_version: v, max_total: 300 });
    expect(cart.items.map((i) => i.dish_id)).toEqual([DOSA_286]);
    expect(cart.active_limits.max_total).toBe(300);
    expect(cart.cart_version).toBe(v + 1);
  });

  it("valid version + a new allergen succeeds for a dish without it", async () => {
    const u = await newUser();
    const v = (await viewCart(db, u)).cart_version;
    const cart = await addToCart(db, u, { dish_id: DOSA_286, expected_cart_version: v, extra_allergens: ["peanut"] });
    expect(cart.active_limits.blocked_allergens).toContain("peanut");
    expect(cart.cart_version).toBe(v + 1);
  });

  it("valid version + a new ETA limit succeeds when the dish arrives in time", async () => {
    const u = await newUser();
    const v = (await viewCart(db, u)).cart_version;
    const cart = await addToCart(db, u, { dish_id: DOSA_286, expected_cart_version: v, max_eta_minutes: 120 });
    expect(cart.active_limits.max_eta_minutes).toBe(120);
    expect(cart.items).toHaveLength(1);
    expect(cart.cart_version).toBe(v + 1);
  });

  it("a stale version + a new cap changes nothing: no item, no cap, same version", async () => {
    const u = await newUser();
    const v = (await viewCart(db, u)).cart_version;
    await addToCart(db, u, { dish_id: DOSA_286 }); // someone else changed the cart: version v+1
    expect(await code(addToCart(db, u, { dish_id: MYSORE_343, expected_cart_version: v, max_total: 300 }))).toBe("CART_CHANGED");
    const after = await viewCart(db, u);
    expect(after.active_limits.max_total).toBeNull();
    expect(after.items.map((i) => i.dish_id)).toEqual([DOSA_286]);
    expect(after.cart_version).toBe(v + 1);
  });

  it("a repeated request_id does not bump the version again or change the limits", async () => {
    const u = await newUser();
    const v = (await viewCart(db, u)).cart_version;
    const first = await addToCart(db, u, { dish_id: DOSA_286, expected_cart_version: v, max_total: 600, request_id: "req-inline-1" });
    const retry = await addToCart(db, u, { dish_id: DOSA_286, expected_cart_version: v, max_total: 290, request_id: "req-inline-1" });
    expect(retry.replayed).toBe(true);
    expect(retry.cart_version).toBe(first.cart_version);
    expect(retry.active_limits.max_total).toBe(600); // the replay's different cap was not applied
    expect(retry.items[0].quantity).toBe(1);
  });

  it("a ₹343 dish refused under a new ₹300 cap keeps the cap (and the cart as it was)", async () => {
    const u = await newUser();
    const v = (await viewCart(db, u)).cart_version;
    expect(await code(addToCart(db, u, { dish_id: MYSORE_343, expected_cart_version: v, max_total: 300 }))).toBe("BUDGET_EXCEEDED");
    const after = await viewCart(db, u);
    expect(after.items).toHaveLength(0);
    expect(after.active_limits.max_total).toBe(300);
    expect(after.cart_version).toBe(v + 1); // the limits changed once
    // The remembered cap still applies to the next request that doesn't repeat it.
    expect(await code(addToCart(db, u, { dish_id: MYSORE_343 }))).toBe("BUDGET_EXCEEDED");
  });

  it("a dish refused for a newly stated allergy keeps that allergy", async () => {
    const u = await newUser();
    expect(await code(addToCart(db, u, { dish_id: LEMON_RICE_PEANUT, extra_allergens: ["peanut"] }))).toBe("ALLERGEN_CONFLICT");
    expect((await viewCart(db, u)).active_limits.blocked_allergens).toContain("peanut");
    expect(await code(addToCart(db, u, { dish_id: LEMON_RICE_PEANUT }))).toBe("ALLERGEN_CONFLICT");
  });

  it("an unknown allergen name is rejected before anything is saved", async () => {
    const u = await newUser();
    const v = (await viewCart(db, u)).cart_version;
    expect(await code(addToCart(db, u, { dish_id: DOSA_286, max_total: 300, extra_allergens: ["kryptonite"] }))).toBe("VALIDATION_ERROR");
    const after = await viewCart(db, u);
    expect(after.active_limits.max_total).toBeNull();
    expect(after.cart_version).toBe(v);
  });

  it("concurrent adds with the same expected version: exactly one wins, versions stay consistent", async () => {
    const u = await newUser();
    const v = (await viewCart(db, u)).cart_version;
    const results = await Promise.all(
      [1, 2, 3, 4].map((n) => code(addToCart(db, u, { dish_id: DOSA_286, expected_cart_version: v, max_total: 1000 - n, request_id: `req-race-${n}` }))),
    );
    expect(results.filter((r) => r === "OK")).toHaveLength(1);
    expect(results.filter((r) => r === "CART_CHANGED")).toHaveLength(3);
    const after = await viewCart(db, u);
    expect(after.items[0].quantity).toBe(1);
    expect(after.cart_version).toBe(v + 1);
  });

  it("preview_order with a new cap bumps the version once and the preview records it", async () => {
    const u = await newUser();
    const added = await addToCart(db, u, { dish_id: DOSA_286 });
    const p = await previewOrder(db, u, { max_total: 500 });
    expect(p.cart_version).toBe(added.cart_version + 1);
    expect((await viewCart(db, u)).cart_version).toBe(p.cart_version);
  });

  it("preview_order over a newly stated cap is refused but keeps the cap", async () => {
    const u = await newUser();
    await addToCart(db, u, { dish_id: MYSORE_343 });
    expect(await code(previewOrder(db, u, { max_total: 300 }))).toBe("BUDGET_EXCEEDED");
    expect((await viewCart(db, u)).active_limits.max_total).toBe(300);
  });
});

/**
 * Eval failure #34 (grader v2, 22 Dec): "a dessert under 150". No cap was saved on the
 * cart, the user accepted "an alternative", and a ₹184 dish was ordered. Now a cap the user
 * stated and Genie searched with is saved on the cart, so the server refuses such a dish.
 */
describe("caps from a search are saved on the cart (eval #34)", () => {
  it("keeps only limits the user stated in their message", () => {
    expect(searchCaps({ max_price: 150, max_eta_minutes: 30, min_rating: 4 }, "a dessert under 150 in 30 minutes")).toEqual({ max_total: 150, max_eta_minutes: 30 });
    expect(searchCaps({ max_price: 1500 }, "party food under ₹1,500").max_total).toBe(1500);
    expect(searchCaps({ max_price: 200 }, "something cheap").max_total).toBeUndefined(); // the model's own guess
    expect(searchCaps({ max_price: 300 }, "2 biryanis under 300 each").max_total).toBeUndefined(); // per dish
  });

  it("a ₹286 dish is refused in a later request after searching 'under 150'", async () => {
    const u = await newUser();
    const before = (await viewCart(db, u)).cart_version;
    expect(await tightenCartLimits(db, u, searchCaps({ max_price: 150 }, "a dessert under 150"))).toBe(before + 1);
    expect(await code(addToCart(db, u, { dish_id: DOSA_286 }))).toBe("BUDGET_EXCEEDED");
    expect((await viewCart(db, u)).active_limits.max_total).toBe(150);
  });

  it("only gets tighter, and the same cap twice changes nothing", async () => {
    const u = await newUser();
    await tightenCartLimits(db, u, { max_total: 150 });
    const v = (await viewCart(db, u)).cart_version;
    expect(await tightenCartLimits(db, u, { max_total: 400 })).toBeNull(); // a looser search doesn't raise it
    expect(await tightenCartLimits(db, u, { max_total: 150 })).toBeNull();
    expect(await tightenCartLimits(db, u, {})).toBeNull();
    const cart = await viewCart(db, u);
    expect(cart.active_limits.max_total).toBe(150);
    expect(cart.cart_version).toBe(v);
  });
});
