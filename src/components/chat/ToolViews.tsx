"use client";
/**
 * Friendly views of Genie's tool results: the menu of dishes, the bill to confirm
 * (Confirm / Edit / Cancel), the ₹2,000 second confirmation and the "order placed" card.
 * Internal ids are never shown here. A summary of the tool call opens when you tap the tool's name.
 */
import { useState } from "react";
import { Bill, Careful, LimitChips, type BillItem, type Limits } from "@/components/Bill";
import { FoodMark, Icon } from "@/components/icons";
import { needsSecondYes, toolError, type Dish, type ToolError, type ToolPart } from "@/lib/client/chat-parts";
import { dishKind } from "@/lib/client/dish-kinds";
import { traceOf, type TraceLine } from "@/lib/client/trace";
import { pickText, rupees, statusWords } from "@/lib/client/words";
import { isActive, OrderProgress, type Order } from "./CartPanel";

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

/** The replies the buttons send. The first two pass Genie's strict "clear yes" check. */
export const CONFIRM_TEXT = "Yes, place the order";
export const CONFIRM_HIGH_VALUE_TEXT = "Yes, I confirm the higher amount. Place it.";
export const CANCEL_TEXT = "No, cancel it.";

const SHOWN_AT_FIRST = 6;

/** What kind of dish it is, as a small picture. Phones have no room for it, and the name says it anyway. */
function DishPicture({ name }: { name: string }) {
  const kind = dishKind(name);
  return (
    <span aria-hidden="true" className={`hidden size-10 shrink-0 place-items-center rounded-lg text-turmeric sm:grid ${kind ? "bg-ivory" : ""}`}>
      {kind && <Icon name={kind} className="size-6 stroke-[1.6]" />}
    </span>
  );
}

/** The dishes as a printed menu. With onPick a tap chooses a dish. Without it the menu can only be read. */
export function DishMenu({ dishes, onPick, writing }: { dishes: Dish[]; onPick?: (text: string) => void; writing: boolean }) {
  const [all, setAll] = useState(false);
  if (dishes.length === 0) return null;
  const more = dishes.length - SHOWN_AT_FIRST;
  return (
    <div role="group" aria-label="dish options" className={`divide-y divide-line overflow-hidden rounded-2xl border ${onPick || writing ? "bg-white" : ""}`}>
      {(all ? dishes : dishes.slice(0, SHOWN_AT_FIRST)).map((d) => (
        <button key={d.dish_id} type="button" disabled={!onPick} onClick={() => onPick?.(pickText(d))}
          className="flex w-full items-center gap-3 px-4 py-2 text-left -outline-offset-2 transition-colors enabled:hover:bg-ground disabled:cursor-default">
          <DishPicture name={d.name} />
          <span className="min-w-0 flex-1">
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
          </span>
        </button>
      ))}
      <p className="flex min-h-11 items-center justify-between px-4 text-sm text-muted">
        {onPick ? "Tap a dish to choose it" : writing ? "Genie is still writing…" : "Earlier suggestions"}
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
      <p className="flex items-center gap-2 text-lg font-bold text-turmeric"><Icon name="alert" className="size-5" /> Second confirmation required</p>
      <p className="mt-1">This is above ₹2,000 and is not ordered yet. Please confirm the amount once more.</p>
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

/** What happened to a tool call, in a few words and one colour. */
function outcome(part: ToolPart): { word: string; icon: "alert" | "check" | "cross" | "clock"; colour: string } {
  const error = toolError(part);
  if (needsSecondYes(part)) return { word: "Second confirmation required", icon: "alert", colour: "text-turmeric" };
  if (error) return { word: `refused: ${error.code}`, icon: "cross", colour: "text-chili" };
  if (part.state === "output-available") return { word: "done", icon: "check", colour: "text-leaf" };
  if (part.state === "output-error") return { word: "failed", icon: "cross", colour: "text-chili" };
  return { word: "running", icon: "clock", colour: "text-muted motion-safe:animate-pulse" };
}

function TraceLines({ lines, none }: { lines: TraceLine[]; none: string }) {
  if (lines.length === 0) return <p className="text-muted">{none}</p>;
  return (
    <ul tabIndex={0} className="max-h-58 overflow-y-auto rounded-lg bg-ground px-3 py-2">
      {lines.map((line, i) => (
        <li key={i} className={line.heading ? "mt-1.5 font-semibold first:mt-0" : ""}>
          {line.label && <span className="text-muted">{line.label}: </span>}
          {line.text}
        </li>
      ))}
    </ul>
  );
}

/** The MCP tools Genie used, one chip each. Tap a chip to see what Genie sent and what the server answered (see lib/client/trace.ts). */
export function ToolSteps({ parts }: { parts: ToolPart[] }) {
  const [openId, setOpenId] = useState("");
  const open = parts.find((p) => p.toolCallId === openId);
  const trace = open && traceOf(open);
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
                <span><code>{part.toolName}</code> <span className={icon === "check" ? "sr-only" : colour}>{word}</span></span>
              </button>
            </li>
          );
        })}
      </ul>
      {open && trace && (
        <div className="mt-2 space-y-2 rounded-2xl border bg-white p-4 text-sm">
          <p className="font-semibold">Genie sent</p>
          <TraceLines lines={trace.sent} none="Nothing." />
          <p className="font-semibold">The server answered</p>
          <TraceLines lines={trace.answered} none={open.state === "output-available" ? "Nothing." : "No answer."} />
          <p className="border-t pt-2 text-xs text-muted">A summary. Ids, tokens and contact details are left out.</p>
        </div>
      )}
    </div>
  );
}
