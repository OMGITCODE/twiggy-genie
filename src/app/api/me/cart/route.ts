import { getDb } from "@/db/client";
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
    return json({ cart, orders });
  } catch (err) {
    return errorResponse(err);
  }
}
