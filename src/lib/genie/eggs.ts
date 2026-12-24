/**
 * "I don't eat meat" doesn't say whether eggs are fine, and nobody wants to be asked about it for no reason.
 *
 *   1. Meat and egg are blocked at once, by code (orderDietFromText in domain/diet.ts saves "veg").
 *   2. Genie asks "Do you eat eggs?" only when the answer matters: the dish they want has egg.
 *   3. A yes allows eggs, never meat. A no, or no clear answer, changes nothing. It is asked once per order.
 */
import type { ModelMessage } from "ai";
import { avoidedAllergens, eatsEggs, isNamedAfterEggs, leavesEggsOpen, namedDiet } from "@/lib/domain/diet";
import { plain } from "@/lib/domain/intent";
import { asksToStartOver } from "@/lib/domain/limits";
import { MADE_WITH_EGG } from "@/lib/services/catalogue";

/** "open": they don't eat meat, and nobody has asked about eggs yet. "yes", "no" and "unclear": they have just answered. */
export type Eggs = "open" | "yes" | "no" | "unclear" | null;

/** "Do you eat eggs?", "Are eggs okay for you?", "Kya aap egg khate hain?" Not "Shall I add the Egg Biryani?" */
const ASKS_ABOUT_EGGS = /\b(?:do you|are|kya)\b.*\b(?:eggs?|and[ae])\b/i;
const asksAboutEggs = (text: string) => (text.match(/[^.!?\n]+\?/g) ?? []).some((question) => ASKS_ABOUT_EGGS.test(question) && /\b(?:eat|okay|ok|fine|kha\w*)\b/i.test(question));

const YES = /^(?:(?:yes|yeah|yep|yup|ya|sure|ok|okay|haan|han|haa|ji|of course|definitely|absolutely)\b|(?:i|we) do$)/;
const NO = /^(?:no|nope|nah|nahi|nahin|never|not really)\b|^(?:i|we) dont$/;
/** "Yes, but only in cakes" is no clear yes. Meat is out anyway, so "yes, but no meat" is one. */
const WITH_A_CONDITION = /\b(?:no|not|dont|never|only|if|except|unless|sometimes|allerg\w*|later|maybe)\b|\?/;

/** The answer to "Do you eat eggs?". */
export function answerAboutEggs(text: string): "yes" | "no" | "unclear" {
  if (eatsEggs(text) || namedDiet(text) === "eggetarian") return "yes";
  const said = plain(text).replace(/\bno (?:problems?|issues?|worries)\b/g, "yes").replace(/\b(?:but |just )*(?:no|not|dont eat|without) (?:any )?(?:meat|chicken|non[ -]?veg)\b/g, "").trim();
  if (namedDiet(text) || avoidedAllergens(text).includes("egg") || NO.test(said)) return "no";
  return YES.test(said) && !WITH_A_CONDITION.test(said) ? "yes" : "unclear";
}

/** Read from the chat of this order, the user's latest message included. */
export function eggsInChat(messages: ModelMessage[]): Eggs {
  const chat = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({ role: m.role, text: typeof m.content === "string" ? m.content : m.content.map((part) => (part.type === "text" ? part.text : "")).join(" ") }))
    .map((m) => ({ ...m, text: m.text.slice(0, 2000) })); // like applyStatedBudget: enough for any order
  const order = chat.slice(Math.max(0, chat.findLastIndex((m) => m.role === "user" && asksToStartOver(m.text))));
  const asked = order.findLastIndex((m) => m.role === "assistant" && asksAboutEggs(m.text));
  const said = order.filter((m, i) => m.role === "user" && i > asked).map((m) => m.text);
  if (asked >= 0) return said.length === 1 && order.slice(0, asked).some((m) => m.role === "user" && leavesEggsOpen(m.text)) ? answerAboutEggs(said[0]) : null;
  return said.some(leavesEggsOpen) && !said.some(namedDiet) ? "open" : null;
}

type Limits = { diet: string; blocked_allergens: readonly string[] };

/** The same, once this message's limits are saved. An egg allergy or a profile without eggs has answered the question already. */
export function eggsNow(said: Eggs, limits: Limits, profileDiet: string): Eggs {
  const allergic = limits.blocked_allergens.includes("egg");
  if (said === "open") return limits.diet === "veg" && profileDiet === "nonveg" && !allergic ? "open" : null;
  if (said === "yes") return limits.diet === "eggetarian" || limits.diet === "nonveg" ? (allergic ? null : "yes") : null;
  return said;
}

const ASK = 'The user said they don\'t eat meat, but not whether they eat eggs. Say in a few words that this dish has egg, and ask exactly "Do you eat eggs?" as your only question. Offer nothing else yet.';

/** What it means for Genie's next reply. Genie reads about the question only when it has a reason to ask it, because a small model asks it at once otherwise. */
export function eggRule(eggs: Eggs, userText: string, cart: { name: string; allergens: string[] }[]): string {
  if (eggs === "open") {
    const inCart = cart.filter((item) => item.allergens.includes("egg")).map((item) => item.name);
    if (inCart.length) return `The cart holds ${inCart.join(", ")}, which has egg. ${ASK}`;
    if (isNamedAfterEggs(userText)) return ASK; // "is the egg biryani okay?"
    return leavesEggsOpen(userText) ? "The user said they don't eat meat. That is saved as the diet above, so ask nothing about their diet. Go on with the food." : "";
  }
  if (eggs === "yes") {
    return "The user has just said that they eat eggs. Dishes with egg are allowed now, meat and fish are not. Go on with what they wrote before your question. If they asked for a dish, search for it, add it and show the preview in this reply, without asking again. If they only asked about a dish, answer that it is fine and offer to add it.";
  }
  if (eggs === "no") return "The user has just said that they don't eat eggs. Don't ask about eggs again. Offer one dish without egg, the closest to what they asked for.";
  if (eggs === "unclear") return "You asked whether the user eats eggs, and this message is no clear yes, so dishes with egg stay blocked. Answer the message, and don't ask about eggs again.";
  return "";
}

/** The usual reason to ask: a dish they want is blocked only because of egg, in a search or when it is added. */
export function askAboutEggs(eggs: Eggs, result: Record<string, unknown>): Record<string, unknown> {
  if (eggs !== "open") return result;
  const { message, error } = result as { message?: string; error?: { message?: string } };
  if (message?.includes(MADE_WITH_EGG)) return { ...result, message: `${message} ${ASK}` };
  if (error?.message?.includes("is egg, which doesn't fit")) return { ...result, error: { ...error, message: `${error.message} ${ASK}` } };
  return result;
}
