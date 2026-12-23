/**
 * Genie's place_order gate, with a real database: a conditional or edited
 * "yes" never passes, and neither does a yes to an old or same-turn preview.
 */
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db/client";
import { AppError } from "@/lib/errors";
import { placeOrderAllowed } from "@/lib/genie/agent";
import { addToCart } from "@/lib/services/cart";
import { placeOrder, previewOrder } from "@/lib/services/checkout";
import { listOrders } from "@/lib/services/orders";
import { makeUser } from "./helpers";
import restaurantsJson from "../data/restaurants.json";
import dishesJson from "../data/dishes.json";

const db = getDb();
afterAll(() => closeDb());
const open = new Set(restaurantsJson.filter((r) => r.is_open && r.city === "Bengaluru").map((r) => r.id));
const safe = dishesJson.find((d) => open.has(d.restaurant_id) && d.veg_type === "veg" && d.allergens.length === 0 && d.price < 400)!;
const later = () => new Date(Date.now() + 1000);

const INVALID = ["Yes, only one.", "Okay, tomorrow.", "Sure, after 8 pm.", "Yes, make it 2.", "Yes, if delivery is free.", "Haan, lekin quantity badal do.", "Yes, actually wait.", "No, cancel it."];

describe("Genie place_order gate", () => {
  it("blocks every conditional or edited yes, allows a clear yes", async () => {
    const u = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(db, u, { dish_id: safe.id });
    const p = await previewOrder(db, u);
    for (const text of INVALID) expect(await placeOrderAllowed(db, u, { confirmation_id: p.confirmation_id }, text, later())).toBe(false);
    expect(await placeOrderAllowed(db, u, { confirmation_id: p.confirmation_id }, "Yes, place the order", later())).toBe(true);
  });

  it("blocks a yes to a preview made in the same turn, or to a replaced preview", async () => {
    const u = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(db, u, { dish_id: safe.id });
    const turnStart = new Date(Date.now() - 1000);
    const sameTurn = await previewOrder(db, u);
    expect(await placeOrderAllowed(db, u, { confirmation_id: sameTurn.confirmation_id }, "yes", turnStart)).toBe(false);
    const newer = await previewOrder(db, u); // replaces sameTurn
    expect(await placeOrderAllowed(db, u, { confirmation_id: sameTurn.confirmation_id }, "yes", later())).toBe(false);
    expect(await placeOrderAllowed(db, u, { confirmation_id: newer.confirmation_id }, "yes", later())).toBe(true);
  });

  it("the ₹2,000 challenge needs its own, later yes", async () => {
    const u = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(db, u, { dish_id: safe.id, quantity: Math.ceil(2001 / safe.price) });
    const p = await previewOrder(db, u);
    const turn2 = later();
    await new Promise((r) => setTimeout(r, 1100));
    let challenge = "";
    try {
      await placeOrder(db, u, { confirmation_id: p.confirmation_id }); // issued during turn 2
    } catch (e) {
      challenge = ((e as AppError).details as { challenge_id: string }).challenge_id;
    }
    const args = { confirmation_id: p.confirmation_id, challenge_id: challenge };
    expect(await placeOrderAllowed(db, u, args, "Yes, I confirm the higher amount. Place it.", turn2)).toBe(false);
    expect(await placeOrderAllowed(db, u, args, "Yes, I confirm the higher amount. Place it.", later())).toBe(true);
  });

  it("a second yes to an order that already went through is answered by the server, with no second order", async () => {
    const u = await makeUser({ diet: "veg", allergens: [], city: "Bengaluru" });
    await addToCart(db, u, { dish_id: safe.id });
    const p = await previewOrder(db, u);
    await placeOrder(db, u, { confirmation_id: p.confirmation_id });
    // The reply got lost, so the user taps "Try again" and the same yes arrives once more.
    expect(await placeOrderAllowed(db, u, { confirmation_id: p.confirmation_id }, "Yes, place the order", later())).toBe(true);
    await expect(placeOrder(db, u, { confirmation_id: p.confirmation_id })).rejects.toMatchObject({ code: "CONFIRMATION_USED" });
    expect(await listOrders(db, u)).toHaveLength(1);
  });
});
