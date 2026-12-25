import type { ReactNode } from "react";
import { forUser, rupees } from "@/lib/client/words";
import { Icon } from "./icons";

export type BillItem = { name: string; quantity: number; unit_price: number };

/** A restaurant bill on paper: the cart, the order to confirm and the example on the home page. */
export function Bill({ heading, restaurant, items, total, children, ...rest }: {
  heading: ReactNode; restaurant: string; items: BillItem[]; total: number; children?: ReactNode; "aria-label"?: string;
}) {
  return (
    <div role="group" className="bill" {...rest}>
      <div>
        {heading}
        <p className="text-xl leading-tight font-bold [font-stretch:88%]">{restaurant}</p>
        <ul className="mt-3 space-y-1.5">
          {items.map((item, i) => (
            <li key={i} className="flex gap-2">
              <span className="flex-1">{item.quantity} × {item.name}</span>
              <span className="tabular-nums">{rupees(item.unit_price * item.quantity)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 flex items-baseline justify-between border-t border-dashed border-edge pt-2 font-bold">
          <span>Total</span>
          <span className="text-2xl tabular-nums">{rupees(total)}</span>
        </p>
        {children}
      </div>
    </div>
  );
}

export type Limits = {
  diet: string;
  blocked_allergens: string[];
  max_total: number | null;
  max_item_price: number | null;
  max_eta_minutes: number | null;
  default_budget: number | null;
};
const DIET_NAMES: Record<string, string> = { veg: "Vegetarian", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Non-vegetarian" };

/** The rules the server checks for this order. The usual budget is only a reminder, so it has no check mark. */
export function LimitChips({ limits }: { limits: Limits }) {
  const rules = [`Diet: ${DIET_NAMES[limits.diet] ?? limits.diet}`, ...limits.blocked_allergens.map((a) => `Avoid: ${a.replace("_", " ")}`)];
  if (limits.max_item_price != null) rules.push(`Per dish: up to ${rupees(limits.max_item_price)}`);
  if (limits.max_total != null) rules.push(`Order limit: ${rupees(limits.max_total)}`);
  if (limits.max_eta_minutes != null) rules.push(`Time limit: ${limits.max_eta_minutes} min`);
  return (
    <ul className="flex flex-wrap gap-1.5">
      {rules.map((rule) => (
        <li key={rule} className="chip"><Icon name="check" className="size-3.5 text-leaf" /> {rule}</li>
      ))}
      {limits.blocked_allergens.length === 0 && <li className="chip text-muted">No allergies saved</li>}
      {limits.default_budget != null && <li className="chip border-dashed text-muted">Usual budget: {rupees(limits.default_budget)} (a reminder)</li>}
    </ul>
  );
}

/** The server's warnings: things to know before saying yes. */
export function Careful({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;
  return (
    <div className="mt-4 flex gap-2 rounded-xl bg-turmeric-soft p-3 text-sm text-turmeric">
      <Icon name="alert" className="mt-0.5 size-4" />
      <div className="space-y-1">{warnings.map((w) => <p key={w}>{forUser(w)}</p>)}</div>
    </div>
  );
}
