import Link from "next/link";
import { Bill, Careful, LimitChips, type BillItem, type Limits } from "@/components/Bill";
import { EmptyBowl, Icon } from "@/components/icons";
import { rupees, statusWords } from "@/lib/client/words";

export type Order = {
  order_id: string;
  restaurant_name?: string;
  placed_at?: string;
  status: string;
  total: number;
  minutes_remaining: number;
  timeline: { status: string; reached: boolean }[];
};
/** What GET /api/me/cart returns. */
export type Panel = {
  cart: {
    restaurant: { name: string } | null;
    items: BillItem[];
    total: number;
    eta_minutes: number | null;
    warnings: string[];
    active_limits: Limits;
  };
  orders: Order[];
};

export const isActive = (order: Order) => !["DELIVERED", "CANCELLED"].includes(order.status);

export function OrderProgress({ order }: { order: Order }) {
  const reached = order.timeline.filter((step) => step.reached).length;
  return (
    <div>
      <p className="flex justify-between gap-2">
        <span className="font-semibold text-leaf">{statusWords(order.status)}</span>
        <span className="text-muted">{order.minutes_remaining} min to go</span>
      </p>
      <div role="img" aria-label={`step ${reached} of ${order.timeline.length}`} className="mt-1.5 flex gap-1">
        {order.timeline.map((step) => <span key={step.status} className={`h-1.5 flex-1 rounded-full ${step.reached ? "bg-leaf" : "bg-line"}`} />)}
      </div>
    </div>
  );
}

/** The column next to the chat: the cart as a bill, the limits of this order and the last orders. An order on its way comes first. */
export function CartPanel({ panel, polling }: { panel: Panel | null; polling: boolean }) {
  if (!panel) return <p className="text-muted">Loading your cart…</p>;
  const { cart, orders } = panel;
  const onItsWay = orders.some(isActive);
  const heading = <h2 className="text-sm font-semibold text-muted [font-stretch:100%]">Your cart</h2>;
  return (
    <div className="flex flex-col gap-6">
      <section>
        {cart.items.length === 0 ? (
          <div className="bill">
            <div>
              {heading}
              <EmptyBowl className="mx-auto mt-3 h-16" />
              <p className="mt-3 text-center">Nothing here yet. Tell Genie what you feel like eating.</p>
            </div>
          </div>
        ) : (
          <Bill heading={heading} restaurant={cart.restaurant?.name ?? ""} items={cart.items} total={cart.total}>
            {cart.eta_minutes != null && <p className="mt-2 flex gap-1.5 text-sm text-muted"><Icon name="clock" className="mt-0.5 size-4" /> Arrives in about {cart.eta_minutes} min</p>}
            <Careful warnings={cart.warnings} />
          </Bill>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold text-muted [font-stretch:100%]">Limits for this order</h2>
        <LimitChips limits={cart.active_limits} />
        <p className="mt-2 text-sm"><Link className="link" href="/profile">Change your diet or allergies</Link></p>
      </section>

      {orders.length > 0 && (
        <section className={onItsWay ? "order-first" : ""}>
          <h2 className="mb-2 flex items-center justify-between text-sm font-semibold text-muted [font-stretch:100%]">
            Recent orders
            {onItsWay && <span className="flex items-center gap-1.5 font-normal text-leaf"><span className="size-2 rounded-full bg-leaf" /> {polling ? "updated every 5 seconds" : "live"}</span>}
          </h2>
          <ul className="divide-y divide-line rounded-2xl border bg-white px-4">
            {orders.map((o) => (
              <li key={o.order_id} className="space-y-2 py-3">
                <p className="flex justify-between gap-2">
                  <span>
                    {o.restaurant_name ?? "Order"}
                    {o.placed_at && <span className="block text-sm text-muted">{new Date(o.placed_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span>}
                  </span>
                  <span className="text-right tabular-nums">
                    {rupees(o.total)}
                    {!isActive(o) && <span className={`block text-sm ${o.status === "DELIVERED" ? "text-leaf" : "text-muted"}`}>{statusWords(o.status)}</span>}
                  </span>
                </p>
                {isActive(o) && <OrderProgress order={o} />}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
