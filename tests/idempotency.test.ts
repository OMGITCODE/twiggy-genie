/**
 * Retry safety: the same request_id changes the cart once, even when two
 * copies arrive at the same time; a new request_id is a new change.
 */
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db/client";
import { AppError } from "@/lib/errors";
import { addToCart, clearCart, viewCart } from "@/lib/services/cart";
import { placeOrder, previewOrder } from "@/lib/services/checkout";
import { reorder } from "@/lib/services/memory";
import { profileInputSchema, updateProfile } from "@/lib/services/users";
import { makeUser } from "./helpers";
import dishesJson from "../data/dishes.json";

const db = getDb();
afterAll(() => closeDb());
const dosa = dishesJson.find((d) => d.restaurant_id === "R001" && d.name.includes("Masala Dosa") && d.allergens.length === 0)!;
const qtyOf = async (u: string) => (await viewCart(db, u)).items.find((i) => i.dish_id === dosa.id)?.quantity ?? 0;

async function code(p: Promise<unknown>) {
  try {
    await p;
    return "OK";
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
}

/** A user who already ordered two dosas once. */
async function userWithPastOrder() {
  const u = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
  await addToCart(db, u, { dish_id: dosa.id, quantity: 2 });
  const p = await previewOrder(db, u);
  const o = await placeOrder(db, u, { confirmation_id: p.confirmation_id });
  return { u, orderId: o.order_id };
}

describe("reorder with request_id", () => {
  it("the same request_id twice leaves two dosas, and says the retry was replayed", async () => {
    const { u, orderId } = await userWithPastOrder();
    const first = await reorder(db, u, { order_id: orderId, request_id: "req-reorder-1" });
    const retry = await reorder(db, u, { order_id: orderId, request_id: "req-reorder-1", expected_cart_version: first.cart_version - 1 });
    expect(retry.replayed).toBe(true); // the ORIGINAL version on a retry is fine
    expect(await qtyOf(u)).toBe(2);
  });

  it("two copies at the same time make one change", async () => {
    const { u, orderId } = await userWithPastOrder();
    await Promise.all([1, 2, 3].map(() => reorder(db, u, { order_id: orderId, request_id: "req-concurrent" })));
    expect(await qtyOf(u)).toBe(2);
  });

  it("a new request_id is a deliberate new reorder", async () => {
    const { u, orderId } = await userWithPastOrder();
    await reorder(db, u, { order_id: orderId, request_id: "req-a-0001" });
    await reorder(db, u, { order_id: orderId, request_id: "req-b-0002" });
    expect(await qtyOf(u)).toBe(4);
  });

  it("a refused reorder keeps the cart and doesn't use up the request_id", async () => {
    const { u, orderId } = await userWithPastOrder();
    await addToCart(db, u, { dish_id: dosa.id, quantity: 1 });
    await updateProfile(db, u, profileInputSchema.parse({ city: "Bengaluru", diet: "jain", allergens: [] }));
    expect(await code(reorder(db, u, { order_id: orderId, request_id: "req-refused-1" }))).toBe("DIET_CONFLICT");
    expect(await qtyOf(u)).toBe(1);
    await updateProfile(db, u, profileInputSchema.parse({ city: "Bengaluru", diet: "veg", allergens: [] }));
    const ok = await reorder(db, u, { order_id: orderId, request_id: "req-refused-1" });
    expect(ok.replayed).toBe(false);
    expect(await qtyOf(u)).toBe(3);
  });
});

describe("add_to_cart with request_id", () => {
  it("retries are applied once; intentional repeats with new ids still add", async () => {
    const u = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await Promise.all([addToCart(db, u, { dish_id: dosa.id, request_id: "add-0001" }), addToCart(db, u, { dish_id: dosa.id, request_id: "add-0001" })]);
    expect(await qtyOf(u)).toBe(1);
    await addToCart(db, u, { dish_id: dosa.id, request_id: "add-0002" });
    await addToCart(db, u, { dish_id: dosa.id }); // no id: always a new change
    expect(await qtyOf(u)).toBe(3);
  });

  it("a request_id can't be reused for a different operation", async () => {
    const { u, orderId } = await userWithPastOrder();
    await clearCart(db, u);
    await addToCart(db, u, { dish_id: dosa.id, request_id: "shared-id-1" });
    expect(await code(reorder(db, u, { order_id: orderId, request_id: "shared-id-1" }))).toBe("VALIDATION_ERROR");
  });
});
