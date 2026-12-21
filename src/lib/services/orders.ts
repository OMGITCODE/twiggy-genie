/**
 * Orders and the status simulator.
 *
 * When an order is placed we save the planned time of every status change.
 * The current status is worked out from those times and the clock, so no
 * background job is needed. ORDER_SIM_SPEED speeds the clock up for demos.
 */
import { and, desc, eq } from "drizzle-orm";
import type { DB, Queryable } from "@/db/client";
import { orderEvents, orderItems, orders } from "@/db/schema";
import { AppError } from "@/lib/errors";

export const STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type OrderStatus = (typeof STATUSES)[number] | "CANCELLED";

export function simSpeed(): number {
  const n = Number(process.env.ORDER_SIM_SPEED ?? 1);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/**
 * Planned timeline in real-world minutes after placing:
 * accepted at 1, preparing at 2, out for delivery when the food is ready
 * (longest prep, at least 3), delivered at the ETA.
 */
export function plannedTimeline(placedAt: Date, prepMinutes: number, etaMinutes: number, speed = simSpeed()) {
  const at = (min: number) => new Date(placedAt.getTime() + (min * 60_000) / speed);
  const out = Math.max(prepMinutes, 3);
  return {
    acceptedAt: at(1),
    preparingAt: at(2),
    outForDeliveryAt: at(Math.min(out, etaMinutes)),
    deliveredAt: at(Math.max(etaMinutes, out + 1)),
  };
}

type OrderRow = typeof orders.$inferSelect;

export function statusAt(o: OrderRow, now = new Date()): OrderStatus {
  if (o.cancelledAt) return "CANCELLED";
  if (now >= o.deliveredAt) return "DELIVERED";
  if (now >= o.outForDeliveryAt) return "OUT_FOR_DELIVERY";
  if (now >= o.preparingAt) return "PREPARING";
  if (now >= o.acceptedAt) return "ACCEPTED";
  return "PLACED";
}

export async function orderView(db: Queryable, o: OrderRow, now = new Date()) {
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, o.id));
  const status = statusAt(o, now);
  const times: Record<(typeof STATUSES)[number], Date> = {
    PLACED: o.placedAt,
    ACCEPTED: o.acceptedAt,
    PREPARING: o.preparingAt,
    OUT_FOR_DELIVERY: o.outForDeliveryAt,
    DELIVERED: o.deliveredAt,
  };
  const remainingMs = Math.max(0, o.deliveredAt.getTime() - now.getTime());
  return {
    order_id: o.id,
    status,
    restaurant_id: o.restaurantId,
    items: items.map((i) => ({ dish_id: i.dishId, name: i.name, unit_price: i.unitPrice, quantity: i.quantity })),
    total: o.total,
    delivery_address: o.deliveryAddress,
    placed_at: o.placedAt.toISOString(),
    eta_minutes: o.etaMinutes,
    // Real-world minutes left (the simulator may run faster than real time).
    minutes_remaining: status === "CANCELLED" || status === "DELIVERED" ? 0 : Math.ceil((remainingMs * simSpeed()) / 60_000),
    timeline: STATUSES.map((s) => ({
      status: s,
      at: times[s].toISOString(),
      reached: status !== "CANCELLED" && now >= times[s],
    })),
    cancelled_at: o.cancelledAt?.toISOString() ?? null,
    can_cancel: status === "PLACED" || status === "ACCEPTED" || status === "PREPARING",
  };
}
export type OrderView = Awaited<ReturnType<typeof orderView>>;

/** Another user's order looks exactly like a missing one, so ids can't be probed. */
function notFound(id: string) {
  return new AppError("ORDER_NOT_FOUND", `No order ${id} for this user.`, {}, 404);
}

/** Without an id, the user's most recently placed order is used. */
export async function trackOrder(db: DB, userId: string, orderId?: string) {
  const [o] = orderId
    ? await db.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.userId, userId))).limit(1)
    : await db.select().from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.placedAt)).limit(1);
  if (!o) throw orderId ? notFound(orderId) : new AppError("ORDER_NOT_FOUND", "This user has no orders yet.", {}, 404);
  return orderView(db, o);
}

export async function cancelOrder(db: DB, userId: string, orderId: string) {
  return db.transaction(async (tx) => {
    const [o] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
      .for("update");
    if (!o) throw notFound(orderId);
    const status = statusAt(o);
    if (status === "CANCELLED") return { ...(await orderView(tx, o)), message: "This order was already cancelled." };
    if (status === "OUT_FOR_DELIVERY" || status === "DELIVERED") {
      throw new AppError("CANNOT_CANCEL", `The order is ${status.replace(/_/g, " ").toLowerCase()}, so it can no longer be cancelled.`, { status });
    }
    const [updated] = await tx.update(orders).set({ cancelledAt: new Date() }).where(eq(orders.id, o.id)).returning();
    await tx.insert(orderEvents).values({ orderId: o.id, type: "CANCELLED", detail: { previous_status: status } });
    return { ...(await orderView(tx, updated)), message: "Order cancelled." };
  });
}

export async function listOrders(db: DB, userId: string, limit = 10) {
  const rows = await db.select().from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.placedAt)).limit(limit);
  return Promise.all(rows.map((o) => orderView(db, o)));
}
