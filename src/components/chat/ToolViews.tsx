"use client";
/**
 * Friendly views of Genie's tool results: dish cards, the order confirmation
 * card (Confirm / Edit / Cancel), the ₹2,000 second-confirmation card and the
 * "order placed" card. Internal ids are never shown here; the raw tool call is
 * still available under "Technical details" for debugging.
 */
import type { UIMessage } from "ai";

export type ToolPart = Extract<UIMessage["parts"][number], { type: "dynamic-tool" }>;

type Dish = { dish_id: string; name: string; price: number; veg_type: string; spice_level: number; eta_minutes: number; rating: number; restaurant?: string };
type Preview = {
  active_limits?: {
    diet: string; blocked_allergens: string[]; max_total: number | null;
    max_item_price: number | null; max_eta_minutes: number | null; default_budget: number | null;
  };
  restaurant_name: string;
  items: { name: string; unit_price: number; quantity: number }[];
  total: number;
  eta_minutes: number;
  delivery_address: string;
  warnings: string[];
  requires_second_confirmation: boolean;
};
type ToolError = { code: string; message: string; amount?: number };

/** The replies the buttons send. Both pass Genie's strict "clear yes" check. */
export const CONFIRM_TEXT = "Yes, place the order";
export const CONFIRM_HIGH_VALUE_TEXT = "Yes, I confirm the higher amount. Place it.";
export const CANCEL_TEXT = "No, cancel it.";

export function toolOutput(part: ToolPart): Record<string, unknown> | null {
  return part.state === "output-available" ? (part.output as Record<string, unknown>) : null;
}
export function toolError(part: ToolPart): ToolError | null {
  const out = toolOutput(part);
  return out && "error" in out ? (out.error as ToolError) : null;
}

/** Dishes from search_restaurants (top dishes per restaurant) or get_menu. */
export function dishesFrom(part: ToolPart): Dish[] {
  const out = toolOutput(part);
  if (!out || toolError(part)) return [];
  if (part.toolName === "search_restaurants") {
    const results = (out.results ?? []) as { name: string; top_dishes: Dish[] }[];
    return results.flatMap((r) => r.top_dishes.map((d) => ({ ...d, restaurant: r.name })));
  }
  if (part.toolName === "get_menu") {
    const name = (out.restaurant as { name?: string } | undefined)?.name;
    return ((out.dishes ?? []) as Dish[]).map((d) => ({ ...d, restaurant: name }));
  }
  return [];
}

function VegDot({ type }: { type: string }) {
  const colour = type === "veg" ? "border-green-700 bg-green-600" : type === "egg" ? "border-amber-700 bg-amber-500" : "border-red-800 bg-red-700";
  return <span title={type === "nonveg" ? "non-veg" : type} className={`inline-block h-2.5 w-2.5 rounded-full border ${colour}`} />;
}

export function DishCards({ dishes }: { dishes: Dish[] }) {
  if (dishes.length === 0) return null;
  return (
    <div className="my-2 grid grid-cols-1 gap-2 sm:grid-cols-2" aria-label="dish options">
      {dishes.slice(0, 6).map((d) => (
        <div key={d.dish_id} className="rounded-lg border bg-white p-2 text-xs shadow-sm">
          <div className="flex items-start gap-1.5">
            <span className="mt-1"><VegDot type={d.veg_type} /></span>
            <span className="flex-1 font-medium">{d.name}</span>
            <span className="font-semibold">₹{d.price}</span>
          </div>
          <div className="mt-1 text-neutral-500">
            {d.restaurant && <span>{d.restaurant} · </span>}
            {d.eta_minutes} min · ★ {d.rating}
            {d.spice_level > 0 && <span title={`spice ${d.spice_level}/5`}> · {"🌶".repeat(Math.min(d.spice_level, 5))}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

/** active: buttons work. replaced: a newer preview exists, so this one can't be confirmed any more. */
type Actions = { onSend: (text: string) => void; onEdit: () => void; active: boolean; replaced?: boolean };

export function ConfirmCard({ preview, onSend, onEdit, active, replaced }: { preview: Preview } & Actions) {
  return (
    <div className="my-2 rounded-lg border-2 border-orange-300 bg-white p-3 text-sm" aria-label="order confirmation">
      <p className="font-semibold">Confirm your order from {preview.restaurant_name}</p>
      <ul className="mt-1 space-y-0.5">
        {preview.items.map((i) => (
          <li key={i.name} className="flex justify-between gap-2">
            <span>{i.quantity} × {i.name}</span>
            <span>₹{i.unit_price * i.quantity}</span>
          </li>
        ))}
      </ul>
      <div className="mt-1 flex justify-between border-t pt-1 font-semibold">
        <span>Total</span>
        <span>₹{preview.total}</span>
      </div>
      <p className="mt-1 text-xs text-neutral-600">To {preview.delivery_address} · about {preview.eta_minutes} min</p>
      {preview.active_limits && (
        <div className="mt-2 rounded bg-orange-50 p-2 text-xs text-neutral-800">
          <p>Diet: {preview.active_limits.diet} · Allergens to avoid: {preview.active_limits.blocked_allergens.join(", ") || "none specified"}</p>
          {preview.active_limits.max_item_price != null && <p>Per dish: up to ₹{preview.active_limits.max_item_price}</p>}
          {preview.active_limits.max_total != null && <p>Order limit: ₹{preview.active_limits.max_total}</p>}
          {preview.active_limits.max_eta_minutes != null && <p>Time limit: {preview.active_limits.max_eta_minutes} min</p>}
          {preview.active_limits.default_budget != null && <p>Usual budget: ₹{preview.active_limits.default_budget} (advisory)</p>}
        </div>
      )}
      {preview.warnings.map((w) => <p key={w} className="text-xs text-amber-700">{w.split(": ").slice(1).join(": ") || w}</p>)}
      {preview.requires_second_confirmation && <p className="mt-1 text-xs text-amber-700">Above ₹2,000: you&apos;ll be asked to confirm the amount once more.</p>}
      {active ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <button onClick={() => onSend(CONFIRM_TEXT)} className="rounded bg-orange-600 px-3 py-1 text-white hover:bg-orange-700">Confirm</button>
          <button onClick={onEdit} className="rounded border px-3 py-1 hover:bg-orange-50">Edit</button>
          <button onClick={() => onSend(CANCEL_TEXT)} className="rounded border px-3 py-1 text-neutral-600 hover:bg-neutral-50">Cancel</button>
        </div>
      ) : replaced ? (
        <p className="mt-2 text-xs text-neutral-500">Replaced by a newer preview below.</p>
      ) : null}
    </div>
  );
}

export function HighValueCard({ error, onSend, onEdit, active }: { error: ToolError } & Actions) {
  return (
    <div className="my-2 rounded-lg border-2 border-amber-400 bg-amber-50 p-3 text-sm" aria-label="high value confirmation">
      <p className="font-semibold">{error.amount ? `₹${error.amount} is` : "This order is"} above ₹2,000. Please confirm the amount.</p>
      {active && (
        <div className="mt-2 flex flex-wrap gap-2">
          <button onClick={() => onSend(CONFIRM_HIGH_VALUE_TEXT)} className="rounded bg-orange-600 px-3 py-1 text-white hover:bg-orange-700">Confirm {error.amount ? `₹${error.amount}` : "amount"}</button>
          <button onClick={onEdit} className="rounded border px-3 py-1 hover:bg-orange-50">Edit</button>
          <button onClick={() => onSend(CANCEL_TEXT)} className="rounded border px-3 py-1 text-neutral-600 hover:bg-neutral-50">Cancel</button>
        </div>
      )}
    </div>
  );
}

export function PlacedCard({ order }: { order: { total: number; eta_minutes: number; items: { name: string; quantity: number }[] } }) {
  return (
    <div className="my-2 rounded-lg border border-green-300 bg-green-50 p-3 text-sm" aria-label="order placed">
      <p className="font-semibold text-green-800">Order placed · ₹{order.total}</p>
      <p className="text-xs text-green-900">{order.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")} · arriving in about {order.eta_minutes} min</p>
    </div>
  );
}

/** The raw tool call, collapsed: useful to show how Genie used MCP, hidden by default. */
export function ToolCard({ part }: { part: ToolPart }) {
  const output = toolOutput(part);
  const error = toolError(part);
  const status =
    part.state === "output-available" ? (error ? `refused: ${error.code}` : "done") : part.state === "output-error" ? "failed" : "running...";
  return (
    <details className="my-1 rounded border border-neutral-200 bg-neutral-50 text-xs">
      <summary className="cursor-pointer px-2 py-1">
        <span className="font-mono">{part.toolName}</span> <span className={error ? "text-red-600" : "text-neutral-500"}>· {status}</span>
      </summary>
      <div className="space-y-1 px-2 pb-2">
        <div className="font-medium">Technical details: input</div>
        <pre className="overflow-x-auto whitespace-pre-wrap">{JSON.stringify(part.input, null, 1)}</pre>
        {output && (
          <>
            <div className="font-medium">Result</div>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap">{JSON.stringify(output, null, 1).slice(0, 3000)}</pre>
          </>
        )}
        {part.state === "output-error" && <pre className="text-red-600">{part.errorText}</pre>}
      </div>
    </details>
  );
}
