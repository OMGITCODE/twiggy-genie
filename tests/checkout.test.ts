/**
 * Guardrails, confirmation flow, concurrency and user isolation, tested
 * against a real Postgres database (the same code the MCP tools call).
 */
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db/client";
import { orderConfirmations, orders, profiles } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { addToCart, clearCart, replaceCartItem, setCartLimits, updateCartItem, viewCart } from "@/lib/services/cart";
import { placeOrder, previewOrder } from "@/lib/services/checkout";
import { cancelOrder, trackOrder } from "@/lib/services/orders";
import { makeUser } from "./helpers";
import restaurantsJson from "../data/restaurants.json";
import dishesJson from "../data/dishes.json";

const db = getDb();
afterAll(() => closeDb());

const restaurantById = new Map(restaurantsJson.map((r) => [r.id, r]));

/** First dish from an open restaurant in `city` that matches `pred`. */
function pick(city: string, pred: (d: (typeof dishesJson)[number]) => boolean, open = true) {
  const d = dishesJson.find((x) => {
    const r = restaurantById.get(x.restaurant_id)!;
    return r.city === city && r.is_open === open && pred(x);
  });
  if (!d) throw new Error("no dish for test");
  return d;
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "OK";
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
}

const vegSafe = (d: (typeof dishesJson)[number]) => d.veg_type === "veg" && d.allergens.length === 0;

describe("add_to_cart guardrails (cart stays unchanged when refused)", () => {
  it("refuses an allergen, a diet break, a closed restaurant, another city and a second restaurant", async () => {
    const u = await makeUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    const ok = pick("Bengaluru", vegSafe);
    await addToCart(db, u, { dish_id: ok.id });

    const peanut = pick("Bengaluru", (d) => d.veg_type === "veg" && d.allergens.includes("peanut"));
    expect(await code(addToCart(db, u, { dish_id: peanut.id }))).toBe("ALLERGEN_CONFLICT");

    const brownie = pick("Bengaluru", (d) => d.name.startsWith("Chocolate Brownie"));
    expect(await code(addToCart(db, u, { dish_id: brownie.id }))).toBe("DIET_CONFLICT");

    const closed = pick("Bengaluru", () => true, false);
    expect(await code(addToCart(db, u, { dish_id: closed.id }))).toBe("RESTAURANT_CLOSED");

    const mumbai = pick("Mumbai", vegSafe);
    expect(await code(addToCart(db, u, { dish_id: mumbai.id }))).toBe("OUT_OF_DELIVERY_AREA");

    const otherRestaurant = pick("Bengaluru", (d) => vegSafe(d) && d.restaurant_id !== ok.restaurant_id);
    expect(await code(addToCart(db, u, { dish_id: otherRestaurant.id }))).toBe("DIFFERENT_RESTAURANT");

    expect(await code(addToCart(db, u, { dish_id: "D9999" }))).toBe("DISH_NOT_FOUND");

    const cart = await viewCart(db, u);
    expect(cart.items.map((i) => i.dish_id)).toEqual([ok.id]);
  });

  it("an egg allergy blocks egg dishes even for a non-veg user", async () => {
    const u = await makeUser({ diet: "nonveg", allergens: ["egg"], city: "Chennai" });
    const eggRice = pick("Chennai", (d) => d.name.startsWith("Egg Fried Rice"));
    expect(await code(addToCart(db, u, { dish_id: eggRice.id }))).toBe("ALLERGEN_CONFLICT");
  });
});

describe("spending caps", () => {
  it("a stated cap is binding: refused addition keeps the old cart, and the cap is remembered", async () => {
    const u = await makeUser({ diet: "veg", city: "Pune" });
    // Find two safe dishes from one restaurant: the first fits under ₹300, both together don't.
    const cheap = pick("Pune", (d) => vegSafe(d) && d.price <= 250 &&
      dishesJson.some((o) => o.restaurant_id === d.restaurant_id && vegSafe(o) && o.id !== d.id && o.price + d.price > 300 && o.price < 1000));
    const second = pick("Pune", (d) => vegSafe(d) && d.restaurant_id === cheap.restaurant_id && d.id !== cheap.id && d.price > 300 - cheap.price);
    await addToCart(db, u, { dish_id: cheap.id, max_total: 300 });
    expect(await code(addToCart(db, u, { dish_id: second.id }))).toBe("BUDGET_EXCEEDED");
    let cart = await viewCart(db, u);
    expect(cart.items).toHaveLength(1);
    expect(cart.active_limits.max_total).toBe(300);

    // A higher cap passed along with a change does NOT raise it...
    expect(await code(addToCart(db, u, { dish_id: second.id, max_total: 5000 }))).toBe("BUDGET_EXCEEDED");
    // ...only set_cart_limits can, and only with the user's own words.
    expect(await code(setCartLimits(db, u, { max_total: 1000 }))).toBe("LIMIT_RAISE_NOT_ALLOWED");
    await setCartLimits(db, u, { max_total: 1000, user_request: "increase my budget to 1000" });
    cart = await addToCart(db, u, { dish_id: second.id });
    expect(cart.items).toHaveLength(2);
  });

  it("extra allergens can be added but never remove profile allergens, and existing items are re-checked", async () => {
    const u = await makeUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    const dairy = pick("Bengaluru", (d) => d.veg_type === "veg" && d.allergens.includes("dairy") && !d.allergens.includes("peanut"));
    await addToCart(db, u, { dish_id: dairy.id });
    const cart = await setCartLimits(db, u, { extra_allergens: ["milk"] });
    expect(cart.active_limits.blocked_allergens).toEqual(["dairy", "peanut"]);
    expect(cart.can_checkout).toBe(false);
    expect(await code(previewOrder(db, u))).toBe("ALLERGEN_CONFLICT");
  });
});

describe("edits", () => {
  it("make it two (absolute quantity), swap keeps the original if the new dish is unsafe", async () => {
    const u = await makeUser({ diet: "veg", allergens: ["peanut"], city: "Delhi" });
    const a = pick("Delhi", vegSafe);
    await addToCart(db, u, { dish_id: a.id });
    let cart = await updateCartItem(db, u, { dish_id: a.id, quantity: 2 });
    cart = await updateCartItem(db, u, { dish_id: a.id, quantity: 2 }); // retry is harmless
    expect(cart.items[0].quantity).toBe(2);

    const unsafe = dishesJson.find((d) => d.restaurant_id === a.restaurant_id && d.allergens.includes("peanut"));
    if (unsafe) {
      expect(await code(replaceCartItem(db, u, { old_dish_id: a.id, new_dish_id: unsafe.id }))).toBe("ALLERGEN_CONFLICT");
      expect((await viewCart(db, u)).items[0].dish_id).toBe(a.id);
    }
    const safe = dishesJson.find((d) => d.restaurant_id === a.restaurant_id && d.id !== a.id && vegSafe(d))!;
    cart = await replaceCartItem(db, u, { old_dish_id: a.id, new_dish_id: safe.id });
    expect(cart.items).toEqual([expect.objectContaining({ dish_id: safe.id, quantity: 2 })]);
  });

  it("a stale expected_cart_version is refused", async () => {
    const u = await makeUser({ diet: "veg", city: "Delhi" });
    const a = pick("Delhi", vegSafe);
    const c1 = await addToCart(db, u, { dish_id: a.id });
    await updateCartItem(db, u, { dish_id: a.id, quantity: 3 });
    expect(await code(updateCartItem(db, u, { dish_id: a.id, quantity: 2, expected_cart_version: c1.cart_version }))).toBe("CART_CHANGED");
  });
});

describe("confirmation flow", () => {
  async function readyCart(city = "Mumbai") {
    const u = await makeUser({ diet: "nonveg", city, budget: 500 });
    const d = pick(city, (x) => x.price < 400);
    await addToCart(db, u, { dish_id: d.id });
    return { u, d };
  }

  it("happy path: preview, place, order uses the profile address, cart is emptied and limits reset", async () => {
    const { u } = await readyCart();
    await setCartLimits(db, u, { max_total: 1500 });
    const p = await previewOrder(db, u);
    const order = await placeOrder(db, u, { confirmation_id: p.confirmation_id });
    expect(order.status).toBe("PLACED");
    expect(order.delivery_address).toBe("Mumbai city centre");
    const cart = await viewCart(db, u);
    expect(cart.items).toHaveLength(0);
    expect(cart.active_limits.max_total).toBeNull();
  });

  it("rejects missing, reused, expired, superseded and stale confirmations", async () => {
    const { u, d } = await readyCart();
    expect(await code(placeOrder(db, u, { confirmation_id: "cf_made_up" }))).toBe("CONFIRMATION_INVALID");

    const first = await previewOrder(db, u);
    const second = await previewOrder(db, u);
    expect(await code(placeOrder(db, u, { confirmation_id: first.confirmation_id }))).toBe("CART_CHANGED"); // superseded

    await updateCartItem(db, u, { dish_id: d.id, quantity: 2 });
    expect(await code(placeOrder(db, u, { confirmation_id: second.confirmation_id }))).toBe("CART_CHANGED"); // cart edited

    const third = await previewOrder(db, u);
    await db.update(orderConfirmations).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(orderConfirmations.id, third.confirmation_id));
    expect(await code(placeOrder(db, u, { confirmation_id: third.confirmation_id }))).toBe("CONFIRMATION_EXPIRED");

    const fourth = await previewOrder(db, u);
    await placeOrder(db, u, { confirmation_id: fourth.confirmation_id });
    expect(await code(placeOrder(db, u, { confirmation_id: fourth.confirmation_id }))).toBe("CONFIRMATION_USED");
  });

  it("two simultaneous place_order calls create exactly one order", async () => {
    const { u } = await readyCart();
    const p = await previewOrder(db, u);
    const results = await Promise.all([1, 2, 3].map(() => code(placeOrder(db, u, { confirmation_id: p.confirmation_id }))));
    expect(results.filter((r) => r === "OK")).toHaveLength(1);
    expect(await db.select().from(orders).where(eq(orders.userId, u))).toHaveLength(1);
  });

  it("two different confirmations for the same cart can't both buy it", async () => {
    const { u } = await readyCart();
    const a = await previewOrder(db, u);
    const b = await previewOrder(db, u);
    // Force the older one back to active to simulate a race between two previews.
    await db.update(orderConfirmations).set({ status: "active" }).where(eq(orderConfirmations.id, a.confirmation_id));
    const results = await Promise.all([a, b].map((p) => code(placeOrder(db, u, { confirmation_id: p.confirmation_id }))));
    expect(results.filter((r) => r === "OK")).toHaveLength(1);
    expect(await db.select().from(orders).where(eq(orders.userId, u))).toHaveLength(1);
  });

  it("re-checks the profile at preview time (allergy added on the website after adding)", async () => {
    const { u, d } = await readyCart("Chennai");
    const allergen = d.allergens[0];
    if (!allergen) return;
    await db.update(profiles).set({ allergens: [allergen] }).where(eq(profiles.userId, u));
    expect(await code(previewOrder(db, u))).toBe("ALLERGEN_CONFLICT");
  });
});

describe("high-value orders", () => {
  it("₹2,001+ needs a second confirmation with a challenge id", async () => {
    const u = await makeUser({ diet: "nonveg", city: "Hyderabad" });
    const d = pick("Hyderabad", (x) => x.price > 250);
    await addToCart(db, u, { dish_id: d.id, quantity: Math.ceil(2001 / d.price) });
    const p = await previewOrder(db, u);
    expect(p.requires_second_confirmation).toBe(true);

    let challenge = "";
    try {
      await placeOrder(db, u, { confirmation_id: p.confirmation_id });
    } catch (e) {
      expect((e as AppError).code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
      challenge = (e as AppError).details.challenge_id as string;
    }
    expect(challenge).toMatch(/^ch_/);
    expect(await db.select().from(orders).where(eq(orders.userId, u))).toHaveLength(0); // nothing placed yet
    expect(await code(placeOrder(db, u, { confirmation_id: p.confirmation_id, challenge_id: "ch_wrong" }))).toBe("CHALLENGE_INVALID");
    const order = await placeOrder(db, u, { confirmation_id: p.confirmation_id, challenge_id: challenge });
    expect(order.total).toBeGreaterThan(2000);
  });

  it("exactly ₹2,000 is a normal order", async () => {
    const d = dishesJson.find((x) => {
      const r = restaurantById.get(x.restaurant_id)!;
      return r.is_open && 2000 % x.price === 0 && 2000 / x.price <= 50;
    })!;
    const u = await makeUser({ diet: "nonveg", city: restaurantById.get(d.restaurant_id)!.city });
    await addToCart(db, u, { dish_id: d.id, quantity: 2000 / d.price });
    const p = await previewOrder(db, u);
    expect(p.total).toBe(2000);
    expect(p.requires_second_confirmation).toBe(false);
    expect((await placeOrder(db, u, { confirmation_id: p.confirmation_id })).status).toBe("PLACED");
  });

  it("over the default budget only adds a warning to the preview", async () => {
    const u = await makeUser({ diet: "nonveg", city: "Mumbai", budget: 200 });
    const d = pick("Mumbai", (x) => x.price > 250 && x.price < 600);
    await addToCart(db, u, { dish_id: d.id });
    const p = await previewOrder(db, u);
    expect(p.over_default_budget).toBe(true);
    expect(p.warnings.join(" ")).toMatch(/usual budget/);
    expect((await placeOrder(db, u, { confirmation_id: p.confirmation_id })).status).toBe("PLACED");
  });
});

describe("user isolation", () => {
  it("user B can't use, see, track or cancel anything of user A", async () => {
    const a = await makeUser({ diet: "veg", city: "Pune" });
    const b = await makeUser({ diet: "veg", city: "Pune" });
    const d = pick("Pune", vegSafe);
    await addToCart(db, a, { dish_id: d.id });
    const p = await previewOrder(db, a);
    expect(await code(placeOrder(db, b, { confirmation_id: p.confirmation_id }))).toBe("CONFIRMATION_INVALID");
    expect((await viewCart(db, b)).items).toHaveLength(0);

    const order = await placeOrder(db, a, { confirmation_id: p.confirmation_id });
    expect(await code(trackOrder(db, b, order.order_id))).toBe("ORDER_NOT_FOUND");
    expect(await code(cancelOrder(db, b, order.order_id))).toBe("ORDER_NOT_FOUND");
    expect(await code(trackOrder(db, b))).toBe("ORDER_NOT_FOUND");
    expect((await trackOrder(db, a)).order_id).toBe(order.order_id);
  });
});

describe("order lifecycle", () => {
  it("cancel before dispatch, stays cancelled, can't cancel after dispatch", async () => {
    const u = await makeUser({ diet: "veg", city: "Delhi" });
    const d = pick("Delhi", vegSafe);
    await addToCart(db, u, { dish_id: d.id });
    const o1 = await placeOrder(db, u, { confirmation_id: (await previewOrder(db, u)).confirmation_id });
    expect((await cancelOrder(db, u, o1.order_id)).status).toBe("CANCELLED");
    expect((await cancelOrder(db, u, o1.order_id)).status).toBe("CANCELLED");
    expect((await trackOrder(db, u, o1.order_id)).status).toBe("CANCELLED");

    await addToCart(db, u, { dish_id: d.id });
    const o2 = await placeOrder(db, u, { confirmation_id: (await previewOrder(db, u)).confirmation_id });
    const past = new Date(Date.now() - 60_000);
    await db.update(orders).set({ acceptedAt: past, preparingAt: past, outForDeliveryAt: past }).where(eq(orders.id, o2.order_id));
    expect((await trackOrder(db, u, o2.order_id)).status).toBe("OUT_FOR_DELIVERY");
    expect(await code(cancelOrder(db, u, o2.order_id))).toBe("CANNOT_CANCEL");
  });

  it("clear_cart empties the cart and invalidates the preview", async () => {
    const u = await makeUser({ diet: "veg", city: "Delhi" });
    await addToCart(db, u, { dish_id: pick("Delhi", vegSafe).id });
    const p = await previewOrder(db, u);
    await clearCart(db, u);
    expect(await code(placeOrder(db, u, { confirmation_id: p.confirmation_id }))).toBe("CART_CHANGED");
  });
});

it("checks the merged quantity before writing a replacement", async () => {
  const user = await makeUser({ diet: "nonveg", city: "Bengaluru" });
  const a = pick("Bengaluru", () => true);
  const b = pick("Bengaluru", (d) => d.restaurant_id === a.restaurant_id && d.id !== a.id);
  await addToCart(db, user, { dish_id: a.id, quantity: 2 });
  const before = await addToCart(db, user, { dish_id: b.id, quantity: 49 });
  const swap = { old_dish_id: a.id, new_dish_id: b.id };
  expect(await code(replaceCartItem(db, user, swap))).toBe("VALIDATION_ERROR");
  expect(await viewCart(db, user)).toMatchObject({ items: before.items, cart_version: before.cart_version });
  const after = await replaceCartItem(db, user, { ...swap, quantity: 1 });
  expect(after.items).toMatchObject([{ dish_id: b.id, quantity: 50 }]);
});
