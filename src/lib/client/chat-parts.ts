/**
 * Reads Genie's reply for the chat page: which tools ran, which dishes they found, and what is waiting
 * for the user's decision. No drawing here, so the rules can be tested without a browser.
 */
import type { UIMessage } from "ai";

export type ToolPart = Extract<UIMessage["parts"][number], { type: "dynamic-tool" }>;
export type Dish = { dish_id: string; name: string; price: number; veg_type: string; spice_level: number; eta_minutes: number; rating: number; restaurant?: string };
export type ToolError = { code: string; message: string; amount?: number };

export function toolOutput(part: ToolPart): Record<string, unknown> | null {
  return part.state === "output-available" ? (part.output as Record<string, unknown>) : null;
}
export function toolError(part: ToolPart): ToolError | null {
  const out = toolOutput(part);
  return out && "error" in out ? (out.error as ToolError) : null;
}
/** Not a real refusal: above ₹2,000 the server asks for one more yes. */
export const needsSecondYes = (part: ToolPart) => toolError(part)?.code === "HIGH_VALUE_CONFIRMATION_REQUIRED";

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

/**
 * One menu for each search or restaurant menu, in the order Genie asked for them. The answers are never mixed: a dish
 * that a later answer has again is only in that later menu, with its newest price and time.
 */
export function menusOf(tools: ToolPart[]): { id: string; dishes: Dish[] }[] {
  const seen = new Set<string>();
  const newestFirst = tools.toReversed().map((part) => {
    const dishes = dishesOf(part).filter((d) => !seen.has(d.dish_id));
    for (const d of dishes) seen.add(d.dish_id);
    return { id: part.toolCallId, dishes };
  });
  return newestFirst.filter((menu) => menu.dishes.length > 0).toReversed();
}

/** The tool results the user acts on: a preview, a ₹2,000 check, or a placed order. */
export function isDecision(p: UIMessage["parts"][number]): p is ToolPart {
  if (p.type !== "dynamic-tool" || p.state !== "output-available") return false;
  if (p.toolName === "preview_order") return !toolError(p);
  return p.toolName === "place_order" && (!toolError(p) || needsSecondYes(p));
}

/** The cards of one reply. If Genie made more than one bill in it, only the last one counts, so only that one is shown. */
export function decisionsOf(tools: ToolPart[]): ToolPart[] {
  const decisions = tools.filter(isDecision);
  const lastBill = decisions.findLast((p) => p.toolName === "preview_order");
  return decisions.filter((p) => p.toolName !== "preview_order" || p === lastBill);
}

/** Genie's reply in reading order. Tool calls that follow each other become one group. */
export function groupParts(parts: UIMessage["parts"]) {
  const groups: ({ text: string } | { tools: ToolPart[] })[] = [];
  for (const part of parts) {
    const last = groups.at(-1);
    if (part.type === "text" && part.text.trim()) groups.push({ text: part.text });
    if (part.type !== "dynamic-tool") continue;
    if (last && "tools" in last) last.tools.push(part);
    else groups.push({ tools: [part] });
  }
  return groups;
}

/**
 * The one menu that can be tapped: the last one in Genie's newest reply. Returns the id of its tool call.
 * No menu is open while Genie is busy, or while a bill or the ₹2,000 check waits for the user's answer.
 * A placed order closes the menus before it, and a search after it opens a new one.
 */
export function openMenu(messages: UIMessage[], ready: boolean): string | undefined {
  const last = messages.at(-1);
  if (!ready || last?.role !== "assistant") return undefined;
  let open: string | undefined;
  for (const part of last.parts) {
    if (part.type !== "dynamic-tool") continue;
    if (dishesOf(part).length > 0) open = part.toolCallId;
    if (!isDecision(part)) continue;
    if (part.toolName === "preview_order" || needsSecondYes(part)) return undefined;
    open = undefined;
  }
  return open;
}
