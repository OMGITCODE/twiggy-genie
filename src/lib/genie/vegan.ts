/**
 * "I'm vegan": the menu data knows vegetarian and dairy, but it has no vegan label. Honey, ghee or butter may
 * not be listed. So nobody can say that a dish is vegan, and Genie must not say it either.
 *
 *   1. "I'm vegan" is saved, by code, as vegetarian without dairy: the closest that the data can check (statedLimits in services/cart.ts).
 *   2. Genie says once what that means, and shows dishes that fit it.
 *   3. "Is this vegan?" gets the facts we have, never a yes.
 */
import type { ModelMessage } from "ai";
import { namesVegan } from "@/lib/domain/diet";
import { asksToStartOver } from "@/lib/domain/limits";

const textOf = (m: ModelMessage) => (typeof m.content === "string" ? m.content : m.content.map((part) => (part.type === "text" ? part.text : "")).join(" ")).slice(0, 2000);

/** Did the user name vegan food in this order? "now": in the latest message for the first time, "before": in an earlier one. */
export function veganInChat(messages: ModelMessage[]): "now" | "before" | null {
  const said = messages.filter((m) => m.role === "user").map(textOf);
  const order = said.slice(Math.max(0, said.findLastIndex((text) => asksToStartOver(text))));
  const first = order.findIndex(namesVegan);
  return first < 0 ? null : first === order.length - 1 ? "now" : "before";
}

const NEVER_CLAIM =
  'The menu has no vegan label, and honey, ghee or butter may not be listed. So never say that a dish or a restaurant is vegan, "vegan-friendly" or free of animal products. ' +
  'You can only say what the data says: the dish is vegetarian, and dairy is or isn\'t listed among its allergens. For a vegan request search with diet "veg" and extra_allergens ["dairy"], and leave the word "vegan" out of the search words.';

/** What it means for Genie's next reply. */
export function veganRule(vegan: "now" | "before" | null): string {
  if (!vegan) return "";
  if (vegan === "before") return `The user named vegan food earlier in this order. ${NEVER_CLAIM} You have explained this already, so don't repeat it unless they ask.`;
  return `The user named vegan food. ${NEVER_CLAIM} Start your reply with this, in the user's language: "The menu has no vegan label. I can only check for vegetarian dishes with no dairy listed, so please ask the restaurant to be sure." Then go on with what they asked.`;
}
