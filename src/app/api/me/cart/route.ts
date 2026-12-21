import { inArray } from "drizzle-orm";
import { getDb } from "@/db/client";
import { restaurants } from "@/db/schema";
import { requireUserId } from "@/lib/auth/session";
import { errorResponse, json } from "@/lib/http";
import { viewCart } from "@/lib/services/cart";
import { listOrders } from "@/lib/services/orders";

/** Cart + recent orders for the live panel next to the Genie chat. */
export async function GET() {
  try {
    const userId = await requireUserId();
    const db = getDb();
    const [cart, orders] = await Promise.all([viewCart(db, userId), listOrders(db, userId, 3)]);
    // The panel shows restaurant names, not internal ids.
    const ids = [...new Set(orders.map((o) => o.restaurant_id))];
    const names = ids.length
      ? new Map((await db.select({ id: restaurants.id, name: restaurants.name }).from(restaurants).where(inArray(restaurants.id, ids))).map((r) => [r.id, r.name]))
      : new Map<string, string>();
    return json({ cart, orders: orders.map((o) => ({ ...o, restaurant_name: names.get(o.restaurant_id) ?? "Restaurant" })) });
  } catch (err) {
    return errorResponse(err);
  }
}
