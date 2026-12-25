"use client";
/**
 * Friendly views of Genie's tool results: the menu of dishes, the bill to confirm
 * (Confirm / Edit / Cancel), the ₹2,000 second confirmation and the "order placed" card.
 * Internal ids are never shown here. The raw tool call opens when you tap the tool's name.
 */
import type { UIMessage } from "ai";
import { useState } from "react";
import { Bill, Careful, LimitChips, type BillItem, type Limits } from "@/components/Bill";
import { FoodMark, Icon } from "@/components/icons";
import { pickText, rupees, statusWords } from "@/lib/client/words";
import { isActive, OrderProgress, type Order } from "./CartPanel";

export type ToolPart = Extract<UIMessage["parts"][number], { type: "dynamic-tool" }>;

type Dish = { dish_id: string; name: string; price: number; veg_type: string; spice_level: number; eta_minutes: number; rating: number; restaurant?: string };
type Preview = {
  active_limits?: Limits;
  restaurant_name: string;
  items: BillItem[];
  total: number;
  eta_minutes: number;
  delivery_address: string;
  warnings: string[];
  requires_second_confirmation: boolean;
};
type ToolError = { code: string; message: string; amount?: number };

/** The replies the buttons send. The first two pass Genie's strict "clear yes" check. */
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
function dishesOf(part: ToolPart): Dish[] {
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

/** When Genie searched more than once: the last search first, and every dish once. */
export function dishesFrom(parts: ToolPart[]): Dish[] {
  const byId = new Map(parts.toReversed().flatMap(dishesOf).map((d) => [d.dish_id, d]));
  return [...byId.values()];
}

const SHOWN_AT_FIRST = 6;

/** The dishes as a printed menu. Tapping a dish chooses it; without onPick the menu is only text. */
export function DishMenu({ dishes, onPick }: { dishes: Dish[]; onPick?: (text: string) => void }) {
  const [all, setAll] = useState(false);
  if (dishes.length === 0) return null;
  const more = dishes.length - SHOWN_AT_FIRST;
  return (
    <div role="group" aria-label="dish options" className="divide-y divide-line overflow-hidden rounded-2xl border bg-white">
      {(all ? dishes : dishes.slice(0, SHOWN_AT_FIRST)).map((d) => (
        <button key={d.dish_id} type="button" disabled={!onPick} onClick={() => onPick?.(pickText(d))}
          className="block w-full px-4 py-2.5 text-left -outline-offset-2 transition-colors enabled:hover:bg-ground disabled:cursor-default">
          <span className="flex items-baseline gap-2">
            <span className="self-start pt-1"><FoodMark type={d.veg_type} /></span>
            <span className="font-semibold">{d.name}</span>
            <span aria-hidden="true" className="min-w-4 flex-1 border-b-2 border-dotted border-line" />
            <span className="font-semibold tabular-nums">{rupees(d.price)}</span>
          </span>
          <span className="flex flex-wrap items-center gap-x-3 pl-6 text-sm text-muted">
            {d.restaurant && <span>{d.restaurant}</span>}
            <span>{d.eta_minutes} min</span>
            <span className="flex items-center gap-1"><Icon name="star" className="size-3" /> {d.rating}</span>
            {d.spice_level > 0 && (
              <span role="img" aria-label={`spice ${d.spice_level} of 5`} title={`spice ${d.spice_level} of 5`} className="flex text-chili">
                {Array.from({ length: d.spice_level }, (_, i) => <Icon key={i} name="chili" className="size-3.5" />)}
              </span>
            )}
          </span>
        </button>
      ))}
      <p className="flex min-h-11 items-center justify-between px-4 text-sm text-muted">
        Tap a dish to choose it
        {more > 0 && !all && <button type="button" onClick={() => setAll(true)} className="py-2.5 font-semibold text-link underline underline-offset-2">Show {more} more</button>}
      </p>
    </div>
  );
}

/** active: buttons work. replaced: a newer preview exists, so this one can't be confirmed any more. */
type Actions = { onSend: (text: string) => void; onEdit: () => void; active: boolean; replaced?: boolean };

function Choices({ yes, yesText, onSend, onEdit }: { yes: string; yesText: string } & Pick<Actions, "onSend" | "onEdit">) {
  return (
    <div className="mt-5 flex flex-wrap gap-2">
      <button type="button" onClick={() => onSend(yesText)} className="btn btn-main min-h-12 basis-full text-lg sm:basis-0 sm:grow">{yes}</button>
      <button type="button" onClick={onEdit} className="btn min-h-12 grow sm:grow-0">Edit</button>
      <button type="button" onClick={() => onSend(CANCEL_TEXT)} className="btn min-h-12 grow sm:grow-0">Cancel</button>
    </div>
  );
}

export function ConfirmCard({ preview, onSend, onEdit, active, replaced }: { preview: Preview } & Actions) {
  return (
    <Bill aria-label="order confirmation" heading={<p className="text-sm text-muted">{replaced ? "An earlier bill" : "Your order"}</p>}
      restaurant={preview.restaurant_name} items={preview.items} total={preview.total}>
      <p className="mt-3 flex gap-1.5 text-sm"><Icon name="clock" className="mt-0.5 size-4" /> Arrives in about {preview.eta_minutes} min</p>
      <p className="mt-1 flex gap-1.5 text-sm"><Icon name="pin" className="mt-0.5 size-4" /> {preview.delivery_address}</p>
      {preview.active_limits && (
        <div className="mt-4">
          <p className="mb-1.5 text-sm text-muted">Checked for this order</p>
          <LimitChips limits={preview.active_limits} />
        </div>
      )}
      <Careful warnings={preview.warnings} />
      {active && <Choices yes="Confirm" yesText={CONFIRM_TEXT} onSend={onSend} onEdit={onEdit} />}
      {replaced && <p className="mt-4 text-sm text-muted">Replaced by a newer bill below.</p>}
    </Bill>
  );
}

export function HighValueCard({ error, onSend, onEdit, active }: { error: ToolError } & Actions) {
  return (
    <div role="group" aria-label="high value confirmation" className="rounded-2xl border border-turmeric bg-turmeric-soft p-4 sm:p-5">
      <p className="flex gap-2 text-turmeric"><Icon name="alert" className="mt-0.5 size-5" /> This is above ₹2,000. Please confirm the amount once more.</p>
      {error.amount && <p className="mt-2 text-4xl font-bold tabular-nums">{rupees(error.amount)}</p>}
      {active && <Choices yes={`Confirm ${error.amount ? rupees(error.amount) : "the amount"}`} yesText={CONFIRM_HIGH_VALUE_TEXT} onSend={onSend} onEdit={onEdit} />}
    </div>
  );
}

type Placed = { total: number; eta_minutes: number; items: { name: string; quantity: number }[] };

/** live: the same order as the side panel tracks it. Phones show its progress here, because the panel is folded there. */
export function PlacedCard({ order, live }: { order: Placed; live?: Order }) {
  return (
    <div role="group" aria-label="order placed" className="rounded-2xl border border-leaf bg-leaf-soft p-4 sm:p-5">
      <p className="flex items-center gap-2 text-lg font-bold text-leaf"><Icon name="check" className="size-5" /> Order placed · {rupees(order.total)}</p>
      <p className="mt-1">{order.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</p>
      {live && !isActive(live) ? (
        <p className="text-muted">{statusWords(live.status)}</p>
      ) : (
        <>
          <p className={`text-muted ${live ? "hidden md:block" : ""}`}>Arrives in about {order.eta_minutes} min</p>
          {live && <div className="mt-3 md:hidden"><OrderProgress order={live} /></div>}
        </>
      )}
    </div>
  );
}

/** What happened to a tool call, in one word and one colour. */
function outcome(part: ToolPart): { word: string; icon: "check" | "cross" | "clock"; colour: string } {
  const error = toolError(part);
  if (error) return { word: `refused: ${error.code}`, icon: "cross", colour: "text-chili" };
  if (part.state === "output-available") return { word: "done", icon: "check", colour: "text-leaf" };
  if (part.state === "output-error") return { word: "failed", icon: "cross", colour: "text-chili" };
  return { word: "running", icon: "clock", colour: "text-muted animate-pulse" };
}

/** The MCP tools Genie used, one chip each. Tap a chip to see what Genie sent and what the server answered. */
export function ToolSteps({ parts }: { parts: ToolPart[] }) {
  const [openId, setOpenId] = useState("");
  const open = parts.find((p) => p.toolCallId === openId);
  return (
    <div>
      <ul aria-label="MCP tools used" className="flex flex-wrap gap-1.5">
        {parts.map((part) => {
          const { word, icon, colour } = outcome(part);
          return (
            <li key={part.toolCallId}>
              <button type="button" aria-expanded={part === open} onClick={() => setOpenId(part === open ? "" : part.toolCallId)}
                className="chip text-left wrap-anywhere text-muted hover:border-edge aria-expanded:border-ink aria-expanded:text-ink">
                <Icon name={icon} className={`size-3.5 ${colour}`} />
                <code>{part.toolName}</code>
                <span className={icon === "check" ? "sr-only" : colour}>{word}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {open && (
        <div className="mt-2 space-y-2 rounded-2xl border bg-white p-4 text-xs">
          <p className="font-semibold">Genie sent</p>
          <pre tabIndex={0} className="max-h-40 overflow-auto whitespace-pre-wrap">{JSON.stringify(open.input, null, 1)}</pre>
          <p className="font-semibold">The server answered</p>
          <pre tabIndex={0} className="max-h-60 overflow-auto whitespace-pre-wrap">
            {open.state === "output-error" ? open.errorText : (JSON.stringify(toolOutput(open), null, 1) ?? "").slice(0, 3000)}
          </pre>
        </div>
      )}
    </div>
  );
}
