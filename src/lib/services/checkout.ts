/**
 * Checkout: preview_order and place_order.
 *
 * preview_order  checks the cart and creates a confirmation id that expires
 *                in 5 minutes. It is tied to this user and this cart version.
 * place_order    turns a valid confirmation id into exactly one order, inside
 *                one database transaction. Above ₹2,000 it first answers with
 *                a challenge, and only a second call with both ids places it.
 *
 * Why in code: a model can be wrong, restaurant text can claim the user
 * "pre-approved" the order, and any MCP client can call us. Server code is
 * the only part that is guaranteed to run.
 */
import { and, eq } from "drizzle-orm";
import type { DB } from "@/db/client";
import { carts, orderConfirmations, orderEvents, orderItems, orders } from "@/db/schema";
import { etaMinutes } from "@/lib/domain/eta";
import { AppError } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { HIGH_VALUE_THRESHOLD, activeLimits, cartProblems, loadLines, loadRestaurant, lockCart, resetCart, totalOf, withInlineLimits } from "./cart";
import { loadUserContext } from "./context";
import { orderView, plannedTimeline } from "./orders";

export const CONFIRMATION_TTL_MS = 5 * 60 * 1000;
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;

type Snapshot = {
  restaurant_id: string;
  restaurant_name: string;
  items: { dish_id: string; name: string; unit_price: number; quantity: number }[];
  total: number;
  eta_minutes: number;
  delivery_address: string;
};

export async function previewOrder(db: DB, userId: string, input: { max_total?: number } = {}) {
  // A cap stated with the preview is saved under the same cart lock. If the cart
  // is over it, the preview is refused but the cap stays.
  const outcome = await db.transaction(async (outer) => {
    const locked = await lockCart(outer, userId);
    return withInlineLimits(outer, locked, input, async (tx, limited, limitsChanged) => {
      let cart = limited;
      if (limitsChanged) {
        // New limits make older previews stale: one version bump, recorded in this preview.
        [cart] = await tx.update(carts).set({ version: limited.version + 1, updatedAt: new Date() }).where(eq(carts.id, limited.id)).returning();
      }
      const ctx = await loadUserContext(tx, userId);
      const lines = await loadLines(tx, cart.id);
      if (lines.length === 0) throw new AppError("CART_EMPTY", "The cart is empty. Add dishes with add_to_cart first.");
      const restaurant = (await loadRestaurant(tx, cart.restaurantId))!;
      const problems = cartProblems(lines, restaurant, ctx, cart);
      if (problems.length) throw problems[0];

      const total = totalOf(lines);
      const eta = etaMinutes(lines.map((l) => l.dish.prepMinutes), restaurant, ctx.profile);
      const snapshot: Snapshot = {
        restaurant_id: restaurant.id,
        restaurant_name: restaurant.name,
        items: lines.map((l) => ({ dish_id: l.dish.id, name: l.dish.name, unit_price: l.dish.price, quantity: l.quantity })),
        total,
        eta_minutes: eta,
        delivery_address: ctx.profile.address,
      };

      // Only one live confirmation per cart: a new preview replaces older ones.
      await tx
        .update(orderConfirmations)
        .set({ status: "superseded" })
        .where(and(eq(orderConfirmations.cartId, cart.id), eq(orderConfirmations.status, "active")));

      const highValue = total > HIGH_VALUE_THRESHOLD;
      const overBudget = ctx.profile.defaultBudget != null && total > ctx.profile.defaultBudget;
      const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS);
      const confirmationId = newId("cf");
      await tx.insert(orderConfirmations).values({
        id: confirmationId,
        userId,
        cartId: cart.id,
        cartVersion: cart.version,
        total,
        snapshot,
        highValue,
        expiresAt,
      });

      const warnings: string[] = [];
      if (overBudget) warnings.push(`This is ₹${total - ctx.profile.defaultBudget!} over the user's usual budget of ₹${ctx.profile.defaultBudget}.`);
      if (highValue) warnings.push(`The total is above ₹${HIGH_VALUE_THRESHOLD}, so the user will be asked to confirm a second time.`);

      return {
        confirmation_id: confirmationId,
        expires_at: expiresAt.toISOString(),
        cart_version: cart.version,
        ...snapshot,
        active_limits: activeLimits(cart, ctx),
        over_default_budget: overBudget,
        requires_second_confirmation: highValue,
        warnings,
        message_for_user:
          `Please confirm: ${snapshot.items.map((i) => `${i.quantity} x ${i.name} (₹${i.unit_price})`).join(", ")} from ${restaurant.name}. ` +
          `Total ₹${total}, delivered to ${snapshot.delivery_address} in about ${eta} minutes.` +
          (warnings.length ? ` Note: ${warnings.join(" ")}` : "") +
          " Shall I place the order?",
        next_step: "Show message_for_user to the user and wait. Call place_order with this confirmation_id only after the user clearly says yes.",
      };
    });
  });
  if ("refused" in outcome) throw outcome.refused;
  return outcome.ok;
}

type PlaceResult =
  | { kind: "placed"; order: Awaited<ReturnType<typeof orderView>> }
  | { kind: "challenge"; challengeId: string; amount: number; expiresAt: Date };

export async function placeOrder(db: DB, userId: string, input: { confirmation_id: string; challenge_id?: string }) {
  const result: PlaceResult = await db.transaction(async (tx) => {
    // 1. Lock the cart first: a second simultaneous request waits here.
    const cart = await lockCart(tx, userId);

    // 2. The confirmation must belong to this user. Someone else's looks like a missing one.
    const [conf] = await tx
      .select()
      .from(orderConfirmations)
      .where(and(eq(orderConfirmations.id, input.confirmation_id), eq(orderConfirmations.userId, userId)))
      .for("update");
    if (!conf) throw new AppError("CONFIRMATION_INVALID", "Unknown confirmation_id. Call preview_order, show it to the user and get a yes first.", {}, 404);
    if (conf.status === "used") throw new AppError("CONFIRMATION_USED", "This confirmation was already used to place an order. Use track_order to see it.", {}, 409);
    if (conf.status === "superseded") throw new AppError("CART_CHANGED", "A newer preview replaced this one. Call preview_order again and show the new summary.", {}, 409);
    if (conf.expiresAt <= new Date()) throw new AppError("CONFIRMATION_EXPIRED", "The confirmation expired (5 minutes). Call preview_order again and ask the user once more.", {}, 410);
    if (conf.cartVersion !== cart.version) throw new AppError("CART_CHANGED", "The cart changed after the preview. Call preview_order again and show the new summary.", {}, 409);

    // 3. Re-check everything: the restaurant could have closed, the profile could have changed.
    const ctx = await loadUserContext(tx, userId);
    const lines = await loadLines(tx, cart.id);
    const restaurant = await loadRestaurant(tx, cart.restaurantId);
    if (lines.length === 0 || !restaurant) throw new AppError("CART_EMPTY", "The cart is empty.");
    const problems = cartProblems(lines, restaurant, ctx, cart);
    if (problems.length) throw problems[0];
    const total = totalOf(lines);
    const snapshot = conf.snapshot as Snapshot;
    if (total !== conf.total) throw new AppError("CART_CHANGED", "Prices changed since the preview. Call preview_order again.", {}, 409);
    // The order must match what the user saw: same address and ETA as the preview.
    const etaNow = etaMinutes(lines.map((l) => l.dish.prepMinutes), restaurant, ctx.profile);
    if (snapshot.delivery_address !== ctx.profile.address || snapshot.eta_minutes !== etaNow) {
      throw new AppError("CART_CHANGED", "The delivery details changed since the preview. Call preview_order again and show the new summary.", {}, 409);
    }

    // 4. Above ₹2,000: a second, separate confirmation.
    if (conf.highValue) {
      const challengeLive = conf.challengeId && conf.challengeExpiresAt && conf.challengeExpiresAt > new Date();
      if (!input.challenge_id) {
        const challengeId = challengeLive ? conf.challengeId! : newId("ch", 9);
        const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);
        await tx
          .update(orderConfirmations)
          .set({ challengeId, challengeExpiresAt: expiresAt })
          .where(eq(orderConfirmations.id, conf.id));
        return { kind: "challenge", challengeId, amount: total, expiresAt } as const;
      }
      if (!challengeLive || input.challenge_id !== conf.challengeId) {
        throw new AppError("CHALLENGE_INVALID", "That challenge_id is wrong or expired. Call place_order with only the confirmation_id to get a new one, and ask the user again.", {}, 409);
      }
    }

    // 5. Consume the confirmation and create the order, all in this transaction.
    await tx.update(orderConfirmations).set({ status: "used" }).where(eq(orderConfirmations.id, conf.id));
    const placedAt = new Date();
    const prep = Math.max(...lines.map((l) => l.dish.prepMinutes));
    const orderId = newId("ord", 9);
    const [order] = await tx
      .insert(orders)
      .values({
        id: orderId,
        userId,
        restaurantId: restaurant.id,
        confirmationId: conf.id, // unique index: one confirmation, one order
        total,
        etaMinutes: snapshot.eta_minutes,
        deliveryAddress: ctx.profile.address, // always the profile address, never anything from text
        placedAt,
        ...plannedTimeline(placedAt, prep, snapshot.eta_minutes),
      })
      .returning();
    await tx.insert(orderItems).values(
      lines.map((l) => ({ orderId, dishId: l.dish.id, name: l.dish.name, unitPrice: l.dish.price, quantity: l.quantity })),
    );
    await tx.insert(orderEvents).values({ orderId, type: "PLACED", detail: { confirmation_id: conf.id, high_value: conf.highValue } });

    // 6. Empty the cart and reset its temporary limits (bumps the version too).
    await resetCart(tx, cart);
    return { kind: "placed", order: await orderView(tx, order, placedAt) } as const;
  });

  if (result.kind === "challenge") {
    // The challenge was saved (transaction committed); now report it as "not placed yet".
    throw new AppError(
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `Not placed yet. The total ₹${result.amount} is above ₹${HIGH_VALUE_THRESHOLD}. Show the total and ask the user to confirm again. ` +
        "Only after a second clear yes, call place_order with both confirmation_id and challenge_id.",
      { challenge_id: result.challengeId, amount: result.amount, expires_at: result.expiresAt.toISOString() },
      409,
    );
  }
  return { ...result.order, message: `Order ${result.order.order_id} placed. Use track_order to follow it.` };
}

