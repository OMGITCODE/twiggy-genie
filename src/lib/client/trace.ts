/**
 * What you see when you open a tool's name in the chat: a short summary of the call, made only for the screen.
 *
 * It works with a list of approved fields. A field that is not on the list is left out, so a new field stays hidden
 * until somebody adds it here. Ids, tokens, email, phone and address are not on the list, and neither are free-text
 * messages, because these can repeat them. The tool result itself and the chat history are never changed.
 */
import { rupees } from "./words";

/** heading: a restaurant with its dishes below it. */
export type TraceLine = { label?: string; text: string; heading?: boolean };

const money = (v: unknown) => rupees(Number(v));
const minutes = (v: unknown) => `${v} min`;
const words = (v: unknown) => (Array.isArray(v) ? v.join(", ") : String(v)).replaceAll("_", " ");

/** Approved fields: the words on the screen, and how the value is written. */
const FIELDS: Record<string, [label: string, write?: (v: unknown) => string]> = {
  query: ["search words"],
  cuisine: ["cuisine"],
  diet: ["diet"],
  quantity: ["quantity"],
  max_price: ["price up to", money],
  max_item_price: ["price per dish up to", money],
  max_dish_price: ["price per dish up to", money],
  max_total: ["order limit", money],
  max_eta_minutes: ["time limit", minutes],
  min_rating: ["rating from"],
  min_spice: ["spice from"],
  max_spice: ["spice up to"],
  extra_allergens: ["allergens to avoid", words],
  blocked_allergens: ["allergens to avoid", words],
  conflicting_allergens: ["contains", words],
  did_you_mean: ["did you mean", words],
  total_matches: ["restaurants found"],
  restaurant_name: ["restaurant"],
  total: ["total", money],
  amount: ["amount", money],
  eta_minutes: ["arrives in", minutes],
  minutes_remaining: ["still to go", minutes],
  default_budget: ["usual budget", money],
  requires_second_confirmation: ["needs a second confirmation"],
  status: ["status"],
  code: ["code"],
  ALLERGEN_CONFLICT: ["dishes hidden for an allergy"],
  DIET_CONFLICT: ["dishes hidden for the diet"],
};

/** Approved groups. Their dishes, items and restaurants are written as one line each, starting with the name. */
const GROUPS = new Set([
  "error", "no_match", "applied_rules", "active_limits", "hidden_unsafe_dishes", "restaurant",
  "results", "top_dishes", "dishes", "items", "near_misses", "blocked_matches", "closed_matches", "orders", "favourites",
]);

const isGroup = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCode = (v: unknown): v is string => typeof v === "string" && /^[A-Z][A-Z_]+$/.test(v);

/** "2 × Masala Dosa · ₹572", "Masala Dosa · ₹286 · 38 min" or "Egg Curry · DIET_CONFLICT" */
function nameLine(o: Record<string, unknown>): string {
  const count = typeof o.quantity === "number" ? o.quantity : null;
  const price = o.price ?? (count == null ? null : Number(o.unit_price) * count);
  return [
    count == null ? o.name : `${count} × ${o.name}`,
    price ? money(price) : null,
    o.eta_minutes == null ? null : minutes(o.eta_minutes),
    o.times_ordered == null ? null : `ordered ${o.times_ordered} times`,
    isCode(o.reason) ? o.reason : null,
  ].filter(Boolean).join(" · ");
}

function read(value: Record<string, unknown>, inGroup: boolean): TraceLine[] {
  const lines: TraceLine[] = [];
  const named = inGroup && typeof value.name === "string";
  if (named) lines.push({ text: nameLine(value), heading: "top_dishes" in value });
  for (const [key, v] of Object.entries(value)) {
    if (v == null || v === "") continue;
    if (GROUPS.has(key)) {
      for (const inner of Array.isArray(v) ? v : [v]) if (isGroup(inner)) lines.push(...read(inner, true));
    } else if (!named && Object.hasOwn(FIELDS, key) && !isGroup(v)) {
      if ((key === "code" || key === "status") && !isCode(v)) continue;
      if (Array.isArray(v) && v.length === 0) continue;
      const [label, write = String] = FIELDS[key];
      lines.push({ label, text: v === true ? "yes" : v === false ? "no" : write(v) });
    }
  }
  return lines;
}

const SECRET_FIELD = /(^|_)(id|token|email|phone|address)$/i;
const SECRET_LOOK = /[^\s@]+@[^\s@]+\.\w+|\+?\d[\d\s().-]{8,}\d|\b[a-z]{2,5}_[\w-]{8,}/g;

/** Every id, token, email, phone and address in this call. An approved text may repeat one, for example a search for "dosa near <address>". */
function secretsIn(value: unknown, key = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((v) => secretsIn(v, key));
  if (isGroup(value)) return Object.entries(value).flatMap(([k, v]) => secretsIn(v, k));
  return SECRET_FIELD.test(key) && typeof value === "string" && value.trim().length > 2 ? [value.trim()] : [];
}

/** The approved lines of one tool call: what Genie sent, and what the server answered. */
export function traceOf(call: { input?: unknown; output?: unknown }): { sent: TraceLine[]; answered: TraceLine[] } {
  const secrets = [...secretsIn(call.input), ...secretsIn(call.output)].sort((a, b) => b.length - a.length);
  const clean = (line: TraceLine): TraceLine => ({
    ...line,
    text: secrets.reduce((text, secret) => text.replaceAll(secret, "(hidden)"), line.text).replace(SECRET_LOOK, "(hidden)"),
  });
  const lines = (value: unknown): TraceLine[] => {
    const approved = isGroup(value) ? read(value, false).map(clean) : [];
    const empty = value == null || value === "" || (isGroup(value) && Object.keys(value).length === 0);
    return approved.length > 0 || empty ? approved : [{ text: "Only details that are left out here." }];
  };
  return { sent: lines(call.input), answered: lines(call.output) };
}
