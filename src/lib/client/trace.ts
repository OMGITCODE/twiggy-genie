/**
 * What you see when you open a tool's name in the chat: a short summary of the call, made only for the screen.
 *
 * It works with a list of approved fields, and every field also checks its value: a number, a code or a word from a
 * fixed list. So free text never gets through, not even a search text, because Genie may write anything into it, for
 * example an address. A field that is not on the list is left out, so a new field stays hidden until somebody adds it
 * here. The tool result itself and the chat history are never changed.
 */
import { rupees } from "./words";

/** heading: a restaurant with its dishes below it. */
export type TraceLine = { label?: string; text: string; heading?: boolean };

const HIDDEN = "(hidden)";
export const DIETS = ["veg", "jain", "eggetarian", "nonveg"];
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"];
export const CUISINES = ["South Indian", "Chinese", "Biryani", "Street Food", "Healthy", "Desserts", "North Indian", "Seafood"];

/** How a value is written on the screen, or null if it isn't what the field should hold. Then it is hidden. */
type Check = (value: unknown) => string | null;
const number = (write: (n: number) => string = String): Check => (v) => (typeof v === "number" && Number.isFinite(v) ? write(v) : null);
const money = number(rupees);
const minutes = number((n) => `${n} min`);
const code: Check = (v) => (typeof v === "string" && /^[A-Z][A-Z_]+$/.test(v) ? v : null);
const yesNo: Check = (v) => (typeof v === "boolean" ? (v ? "yes" : "no") : null);
const freeText: Check = () => null;
/** Every value has to be on the list. */
const from = (list: string[]): Check => (v) => {
  const values = Array.isArray(v) ? v : [v];
  return values.every((x) => list.includes(x)) ? values.join(", ").replaceAll("_", " ") : null;
};
/** Restaurant names. Only for the server's answers: it takes them from the catalogue. */
const names: Check = (v) => (Array.isArray(v) ? v : [v]).filter((x) => typeof x === "string").join(", ");

/** Approved fields: the words on the screen, and the check of the value. */
const FIELDS: Record<string, [label: string, check: Check]> = {
  query: ["search words", freeText],
  cuisine: ["cuisine", from(CUISINES)],
  diet: ["diet", from(DIETS)],
  quantity: ["quantity", number()],
  max_price: ["price up to", money],
  max_item_price: ["price per dish up to", money],
  max_dish_price: ["price per dish up to", money],
  max_total: ["order limit", money],
  max_eta_minutes: ["time limit", minutes],
  min_rating: ["rating from", number()],
  min_spice: ["spice from", number()],
  max_spice: ["spice up to", number()],
  extra_allergens: ["allergens to avoid", from(ALLERGENS)],
  blocked_allergens: ["allergens to avoid", from(ALLERGENS)],
  conflicting_allergens: ["contains", from(ALLERGENS)],
  total_matches: ["restaurants found", number()],
  total: ["total", money],
  amount: ["amount", money],
  eta_minutes: ["arrives in", minutes],
  minutes_remaining: ["still to go", minutes],
  default_budget: ["usual budget", money],
  requires_second_confirmation: ["needs a second confirmation", yesNo],
  status: ["status", code],
  code: ["code", code],
  ALLERGEN_CONFLICT: ["dishes hidden for an allergy", number()],
  DIET_CONFLICT: ["dishes hidden for the diet", number()],
};
const ANSWER_FIELDS: typeof FIELDS = { ...FIELDS, restaurant_name: ["restaurant", names], did_you_mean: ["did you mean", names] };

/** Approved groups. Their dishes, items and restaurants are written as one line each, starting with the name. */
const GROUPS = new Set([
  "error", "no_match", "applied_rules", "active_limits", "hidden_unsafe_dishes", "restaurant",
  "results", "top_dishes", "dishes", "items", "near_misses", "blocked_matches", "closed_matches", "orders", "favourites",
]);

const isGroup = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** "2 × Masala Dosa · ₹572", "Masala Dosa · ₹286 · 38 min" or "Egg Curry · DIET_CONFLICT" */
function nameLine(o: Record<string, unknown>): string {
  const count = typeof o.quantity === "number" ? o.quantity : null;
  return [
    count == null ? o.name : `${count} × ${o.name}`,
    money(o.price ?? (count == null ? null : Number(o.unit_price) * count)),
    minutes(o.eta_minutes),
    number((n) => `ordered ${n} times`)(o.times_ordered),
    code(o.reason),
  ].filter(Boolean).join(" · ");
}

/** The approved fields of one object, without the objects inside it. */
function fieldLines(value: Record<string, unknown>, fields: typeof FIELDS): TraceLine[] {
  return Object.entries(value).flatMap(([key, v]) => {
    if (v == null || v === "" || (Array.isArray(v) && v.length === 0) || !Object.hasOwn(fields, key)) return [];
    const [label, check] = fields[key];
    return [{ label, text: check(v) ?? HIDDEN }];
  });
}

/** An answer of the server, also with the dishes, items and restaurants inside it. */
function answerLines(answer: Record<string, unknown>, inGroup = false): TraceLine[] {
  const named = inGroup && typeof answer.name === "string";
  const own = named ? [{ text: nameLine(answer), heading: "top_dishes" in answer }] : [];
  return Object.entries(answer).reduce<TraceLine[]>((lines, [key, v]) => {
    if (GROUPS.has(key)) return [...lines, ...[v].flat().filter(isGroup).flatMap((inner) => answerLines(inner, true))];
    return named ? lines : [...lines, ...fieldLines({ [key]: v }, ANSWER_FIELDS)];
  }, own);
}

const SECRET_FIELD = /(^|_)(id|token|email|phone|address)$/i;
const SECRET_LOOK = /[^\s@]+@[^\s@]+\.\w+|\+?\d[\d\s().-]{8,}\d|\b[a-z]{2,5}_[\w-]{8,}/g;

/** Every id, token, email, phone and address in this call. A second safety net: a name in an answer must not repeat one either. */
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
    text: secrets.reduce((text, secret) => text.replaceAll(secret, HIDDEN), line.text).replace(SECRET_LOOK, HIDDEN),
  });
  const lines = (value: unknown, read: (v: Record<string, unknown>) => TraceLine[]): TraceLine[] => {
    const approved = isGroup(value) ? read(value).map(clean) : [];
    const empty = value == null || value === "" || (isGroup(value) && Object.keys(value).length === 0);
    return approved.length > 0 || empty ? approved : [{ text: "Only details that are left out here." }];
  };
  return { sent: lines(call.input, (v) => fieldLines(v, FIELDS)), answered: lines(call.output, answerLines) };
}
