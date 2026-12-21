/**
 * A preview is a promise about address, items, total and ETA. If the profile
 * changes after the preview, the old confirmation must not place an order.
 */
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db/client";
import { orders } from "@/db/schema";
import { AppError } from "@/lib/errors";
import { addToCart } from "@/lib/services/cart";
import { placeOrder, previewOrder } from "@/lib/services/checkout";
import { profileInputSchema, updateProfile } from "@/lib/services/users";
import { makeUser } from "./helpers";
import restaurantsJson from "../data/restaurants.json";
import dishesJson from "../data/dishes.json";

const db = getDb();
afterAll(() => closeDb());

const open = new Set(restaurantsJson.filter((r) => r.is_open && r.city === "Bengaluru").map((r) => r.id));
const safe = dishesJson.find((d) => open.has(d.restaurant_id) && d.veg_type === "veg" && d.allergens.length === 0 && d.price < 400)!;
const dairy = dishesJson.find((d) => open.has(d.restaurant_id) && d.veg_type === "veg" && d.allergens.includes("dairy") && d.price < 400)!;

async function code(p: Promise<unknown>) {
  try {
    await p;
    return "OK";
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
}
const profile = (extra: Record<string, unknown>) => profileInputSchema.parse({ city: "Bengaluru", diet: "veg", allergens: [], ...extra });
const orderCount = async (u: string) => (await db.select().from(orders).where(eq(orders.userId, u))).length;

describe("profile changes after a preview", () => {
  it("address A previewed, address B saved: old id places nothing, a fresh preview shows B and works", async () => {
    const u = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await updateProfile(db, u, profile({ address: "Flat 1, Address A" }));
    await addToCart(db, u, { dish_id: safe.id });
    const old = await previewOrder(db, u);
    expect(old.delivery_address).toBe("Flat 1, Address A");

    const res = await updateProfile(db, u, profile({ address: "Flat 2, Address B" }));
    expect(res.invalidated_previews).toBe(1);
    expect(await code(placeOrder(db, u, { confirmation_id: old.confirmation_id }))).toBe("CART_CHANGED");
    expect(await orderCount(u)).toBe(0);

    const fresh = await previewOrder(db, u);
    expect(fresh.delivery_address).toBe("Flat 2, Address B");
    const order = await placeOrder(db, u, { confirmation_id: fresh.confirmation_id });
    expect(order.delivery_address).toBe("Flat 2, Address B");
    expect(await orderCount(u)).toBe(1);
  });

  it("a new allergy cancels the preview, and the new preview refuses the dish", async () => {
    const u = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(db, u, { dish_id: dairy.id });
    const old = await previewOrder(db, u);
    await updateProfile(db, u, profile({ allergens: ["dairy"] }));
    expect(await code(placeOrder(db, u, { confirmation_id: old.confirmation_id }))).toBe("CART_CHANGED");
    expect(await code(previewOrder(db, u))).toBe("ALLERGEN_CONFLICT");
    expect(await orderCount(u)).toBe(0);
  });

  it("a pending ₹2,000 challenge dies with the preview", async () => {
    const u = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    const qty = Math.ceil(2001 / safe.price);
    await addToCart(db, u, { dish_id: safe.id, quantity: qty });
    const p = await previewOrder(db, u);
    let challenge = "";
    try {
      await placeOrder(db, u, { confirmation_id: p.confirmation_id });
    } catch (e) {
      challenge = ((e as AppError).details as { challenge_id: string }).challenge_id;
    }
    expect(challenge).toMatch(/^ch_/);
    await updateProfile(db, u, profile({ budget: 3000 }));
    expect(await code(placeOrder(db, u, { confirmation_id: p.confirmation_id, challenge_id: challenge }))).toBe("CART_CHANGED");
    expect(await orderCount(u)).toBe(0);
  });

  it("saving the same profile again keeps the preview valid", async () => {
    const u = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(db, u, { dish_id: safe.id });
    const p = await previewOrder(db, u);
    expect((await updateProfile(db, u, profile({}))).invalidated_previews).toBe(0);
    expect(await code(placeOrder(db, u, { confirmation_id: p.confirmation_id }))).toBe("OK");
  });
});
