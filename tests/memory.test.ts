/**
 * Preference memory: past orders, favourites and "order again", always
 * re-checked against the user's CURRENT rules.
 */
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db/client";
import { AppError } from "@/lib/errors";
import { addToCart, viewCart } from "@/lib/services/cart";
import { placeOrder, previewOrder } from "@/lib/services/checkout";
import { pastOrders, reorder } from "@/lib/services/memory";
import { listOrders } from "@/lib/services/orders";
import { profileInputSchema, updateProfile } from "@/lib/services/users";
import { makeUser } from "./helpers";
import restaurantsJson from "../data/restaurants.json";
import dishesJson from "../data/dishes.json";

const db = getDb();
afterAll(() => closeDb());

const open = new Set(restaurantsJson.filter((r) => r.is_open && r.city === "Bengaluru").map((r) => r.id));
// A veg dish whose only allergen is dairy, cheap enough to stay under any warning.
const dairyDish = dishesJson.find((d) => open.has(d.restaurant_id) && d.veg_type === "veg" && d.allergens.length === 1 && d.allergens[0] === "dairy" && d.price < 400)!;

async function code(p: Promise<unknown>) {
  try {
    await p;
    return "OK";
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
}

async function orderOnce(userId: string, dishId: string, quantity: number) {
  await addToCart(db, userId, { dish_id: dishId, quantity });
  const p = await previewOrder(db, userId);
  return placeOrder(db, userId, { confirmation_id: p.confirmation_id });
}

describe("past orders and reorder", () => {
  it("lists past orders and favourites, and reorder fills the cart without placing an order", async () => {
    const u = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    expect((await pastOrders(db, u)).orders).toHaveLength(0);

    const first = await orderOnce(u, dairyDish.id, 2);
    const mem = await pastOrders(db, u);
    expect(mem.orders[0].order_id).toBe(first.order_id);
    expect(mem.orders[0].items[0]).toMatchObject({ dish_id: dairyDish.id, quantity: 2, orderable_now: true });
    expect(mem.favourites[0]).toMatchObject({ dish_id: dairyDish.id, times_ordered: 1 });

    const cart = await reorder(db, u, { order_id: first.order_id });
    expect(cart.items).toEqual([expect.objectContaining({ dish_id: dairyDish.id, quantity: 2 })]);
    expect(await listOrders(db, u)).toHaveLength(1); // still only the first order: reorder never places
  });

  it("re-checks a new allergy: shown as not orderable, and reorder is refused with the cart unchanged", async () => {
    const u = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const first = await orderOnce(u, dairyDish.id, 1);
    await updateProfile(db, u, profileInputSchema.parse({ city: "Bengaluru", diet: "veg", allergens: ["milk"] }));

    const mem = await pastOrders(db, u);
    expect(mem.orders[0].items[0].orderable_now).toBe(false);
    expect(mem.orders[0].items[0].reason).toContain("dairy");
    expect(await code(reorder(db, u, { order_id: first.order_id }))).toBe("ALLERGEN_CONFLICT");
    expect((await viewCart(db, u)).items).toHaveLength(0);
  });

  it("another user's order id is simply not found", async () => {
    const a = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const b = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const order = await orderOnce(a, dairyDish.id, 1);
    expect(await code(reorder(db, b, { order_id: order.order_id }))).toBe("ORDER_NOT_FOUND");
    expect((await pastOrders(db, b)).orders).toHaveLength(0);
  });
});
