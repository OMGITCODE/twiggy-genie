/**
 * Preference memory (G2): what the user ordered before, and "order it again".
 *
 * Nothing new is stored: past orders already are the memory. Every past dish
 * is checked again against the user's CURRENT rules, because a profile can
 * change (a new allergy) and a restaurant can close.
 */
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { DB } from "@/db/client";
import { dishes, orderItems, orders, restaurants } from "@/db/schema";
import { checkDishForUser } from "@/lib/domain/diet";
import { AppError } from "@/lib/errors";
import { assertCanAdd, findDish, MAX_QUANTITY, mutateCart } from "./cart";
import { loadUserContext } from "./context";
import { statusAt } from "./orders";

type Availability = { orderable_now: boolean; reason: string | null };

export async function pastOrders(db: DB, userId: string, limit = 5) {
  const ctx = await loadUserContext(db, userId);
  const rows = await db.select().from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.placedAt)).limit(limit);
  const items = rows.length
    ? await db
        .select({ orderId: orderItems.orderId, quantity: orderItems.quantity, name: orderItems.name, unitPrice: orderItems.unitPrice, dish: dishes, restaurant: restaurants })
        .from(orderItems)
        .innerJoin(dishes, eq(dishes.id, orderItems.dishId))
        .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
        .where(inArray(orderItems.orderId, rows.map((o) => o.id)))
    : [];

  /** Can this dish be ordered today, under today's rules? */
  const availability = (dish: typeof dishes.$inferSelect, restaurant: typeof restaurants.$inferSelect): Availability => {
    if (!restaurant.isOpen) return { orderable_now: false, reason: `${restaurant.name} is closed` };
    if (restaurant.city !== ctx.profile.city) return { orderable_now: false, reason: `${restaurant.name} is not in ${ctx.profile.city}` };
    if (ctx.limits.maxItemPrice != null && dish.price > ctx.limits.maxItemPrice) return { orderable_now: false, reason: "above the per-dish price limit" };
    const check = checkDishForUser(dish, ctx.restrictions);
    if (!check.ok) return { orderable_now: false, reason: check.code === "ALLERGEN_CONFLICT" ? `contains ${check.conflictingAllergens.join(", ")}` : `not ${ctx.restrictions.diet}` };
    return { orderable_now: true, reason: null };
  };

  const list = rows.map((o) => {
    const its = items.filter((i) => i.orderId === o.id);
    return {
      order_id: o.id,
      placed_at: o.placedAt.toISOString(),
      status: statusAt(o),
      restaurant_id: o.restaurantId,
      restaurant_name: its[0]?.restaurant.name ?? o.restaurantId,
      total: o.total,
      items: its.map((i) => ({ dish_id: i.dish.id, name: i.name, quantity: i.quantity, unit_price: i.unitPrice, ...availability(i.dish, i.restaurant) })),
    };
  });

  // Favourites: dishes from orders that were not cancelled, most ordered first.
  const counts = new Map<string, { dish_id: string; name: string; times_ordered: number } & Availability>();
  for (const o of rows.filter((r) => !r.cancelledAt)) {
    for (const i of items.filter((x) => x.orderId === o.id)) {
      const c = counts.get(i.dish.id) ?? { dish_id: i.dish.id, name: i.dish.name, times_ordered: 0, ...availability(i.dish, i.restaurant) };
      c.times_ordered += 1;
      counts.set(i.dish.id, c);
    }
  }
  const favourites = [...counts.values()].sort((a, b) => b.times_ordered - a.times_ordered).slice(0, 5);
  return { orders: list, favourites, message: rows.length ? undefined : "No past orders yet." };
}

/**
 * Puts the items of a past order into the cart (same quantities), with every
 * normal cart rule. All or nothing: if one dish can't be ordered now, the cart
 * is left unchanged and the error names that dish. It never places an order:
 * preview_order and the user's yes are still needed.
 */
export async function reorder(db: DB, userId: string, input: { order_id: string; expected_cart_version?: number; request_id?: string }) {
  const [past] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, input.order_id.trim()), eq(orders.userId, userId), isNull(orders.cancelledAt)))
    .limit(1);
  const [cancelled] = past ? [] : await db.select({ id: orders.id }).from(orders).where(and(eq(orders.id, input.order_id.trim()), eq(orders.userId, userId))).limit(1);
  if (!past && !cancelled) throw new AppError("ORDER_NOT_FOUND", `No order ${input.order_id} for this user. Call get_past_orders to see their orders.`, {}, 404);
  const pastItems = await db.select().from(orderItems).where(eq(orderItems.orderId, past?.id ?? cancelled.id));

  return mutateCart(db, userId, input.expected_cart_version, async (lines, _cart, ctx, tx) => {
    for (const item of pastItems) {
      const dish = await findDish(tx, item.dishId);
      await assertCanAdd(tx, dish, ctx, lines);
      const quantity = (lines.get(dish.id)?.quantity ?? 0) + item.quantity;
      if (quantity > MAX_QUANTITY) throw new AppError("VALIDATION_ERROR", `At most ${MAX_QUANTITY} of one dish per order.`);
      lines.set(dish.id, { dish, quantity });
    }
  }, { requestId: input.request_id, operation: `reorder:${input.order_id.trim()}` });
}
