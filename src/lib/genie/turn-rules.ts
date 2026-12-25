/**
 * What the user's latest message means for Genie's next reply. Worked out in code, because a small
 * model misses it easily, and added to the end of the instructions for this one reply only.
 *
 * Who picks the dish? When the user leaves that to Genie, one more question is the wrong answer:
 *   "an alternative is fine, you pick a safe one"     -> Genie picks now, inside every limit
 *   "you choose, as long as it is what I asked for"   -> Genie picks now, but only what meets the condition
 *   "don't pick for me", "which one would you pick?"  -> the user still chooses
 *
 * Picking a dish and ordering it are two decisions. None of these messages is a yes (consent.ts),
 * so the preview still waits for one.
 */
import type { ModelMessage } from "ai";
import { clausesOf, isClearRequest, plain } from "@/lib/domain/intent";
import { budgetFromText } from "@/lib/domain/limits";

export type Choice = "free" | "on a condition" | null;

const FINE = String.raw`(?:(?:is|are|s|would be|will be|sounds?)(?: \w+)? (?:fine|ok|okay|good|great|alright|acceptable|cool|perfect)|works?|will do|will work|chalega|chalegi)`;
const PICK = "(?:pick(?! up)|choose|decide|select)";
const LIKE = "(?:recommends?|suggests?|likes?|prefers?|picks?|chooses?|thinks?|wants?|has|have|got)";
const LEAVES_THE_CHOICE = new RegExp(
  [
    String.raw`(?<!\b(?:would|will|do|did|should|what|which|how) )\byou(?: can| may| could| just| please| also)* ${PICK}\b`, // "you pick a safe one"
    String.raw`\b${PICK}\b(?: \w+){0,4} for (?:me|us)\b|^(?:just |so |then |please |ok |okay )*${PICK}$|\blet genie ${PICK}\b`, // "pick one for me"
    String.raw`\b(?:pick|choose|select) (?:any|anything|something|one|whichever|whatever)\b`,
    String.raw`\b(?:your|genies|dealers) (?:choice|pick|call|recommendations?|suggestions?)\b`, // "go with your recommendation"
    String.raw`\b(?:up to you|surprise me|i trust you|leave (?:it|that|this) to you)\b`,
    String.raw`\b(?:whatever|whichever)(?: \w+){0,2} ${LIKE}\b|\banything you ${LIKE}\b|\bopen to anything\b|\bwhatever(?:s| is)?(?: \w+)? (?:good|best|nice|popular|available|cheap\w*|fast\w*|quick\w*)\b`, // "whatever they recommend"
    String.raw`\b(?:get|give|bring|order|add|with|have|take|send)(?: me| us)? what (?:you|they|the \w+) ${LIKE}\b`,
    String.raw`\b(?:any(?:thing|one)?(?! (?:time|day))(?: \w+){0,3}|either(?: one)?|(?:alternatives?|substitutes?|something (?:else|similar)|another(?: one| dish| restaurant| place)?)(?: too)?) ${FINE}\b`, // "an alternative is fine"
    String.raw`\b(?:get|give|bring|order|add|send)(?: me| us)? anything\b|^(?:just |ok |okay |sure )*anything(?: at all| really)?$`,
    String.raw`\b(?:either|any)(?: one| of (?:them|those|these))$`,
    String.raw`\b(?:tum|aap|tu)(?: hi| khud| log)* (?:${PICK}|chun|dekh)\b|\b(?:kuch|koi) bhi (?:chalega|chalegi|theek|sahi|de do|bhej|mangwa|la do)|\bjo (?:tumhe|tumhein|aapko)(?: \w+)? (?:theek|sahi|accha|acha|pasand)\b`, // Hinglish
  ].join("|"),
);
/** These say "don't" or "no", but they leave the choice open all the same. "I don't mind spicy food" doesn't. */
const NO_PREFERENCE = /\b(?:dont|do not)(?: really)? (?:mind|care)(?: (?:which|what)(?: one)?)?$|\bno preferences?$|^(?:it )?(?:really )?(?:doesnt|does not)(?: really)? matter(?: to me)?$|\bnot (?:picky|fussy)\b/;
/** "…as long as it is what I asked for", "only a dosa", "no alternatives". */
const ON_A_CONDITION = /\b(?:as long as|so long as|provided|only|sirf|must|has to|have to|except|anything but|other than|same (?:dish|thing|item|one)|no (?:other|alternatives?|substitut\w*|replacements?)|nothing else)\b|\b(?:what|that|which|like|as) (?:i|we)(?: have| had| just)? (?:asked?|want(?:ed)?|said|ordered|requested|mentioned|told|named)\b/;

/** Did the user leave the choice of the dish to Genie in this message? */
export function delegatedChoice(text: string): Choice {
  const said = plain(text);
  const leavesIt = clausesOf(said).some((c) => NO_PREFERENCE.test(c.text) || (isClearRequest(c) && LEAVES_THE_CHOICE.test(c.text)));
  if (!leavesIt) return null;
  return ON_A_CONDITION.test(said) ? "on a condition" : "free";
}

/** What the user is answering: an order on the screen that waits for a yes, a question, or nothing. */
export type LeftOpen = "an order" | "a question" | null;

/** Read from Genie's last reply, tool results included. */
export function leftOpen(messages: ModelMessage[]): LeftOpen {
  const end = messages.findLastIndex((m) => m.role !== "user") + 1;
  const reply = messages.slice(messages.slice(0, end).findLastIndex((m) => m.role === "user") + 1, end);
  // Only a preview and the second approval above ₹2,000 return these ids.
  if (reply.some((m) => m.role === "tool" && /"(?:confirmation|challenge)_id"/.test(JSON.stringify(m.content)))) return "an order";
  const said = reply.filter((m) => m.role === "assistant").flatMap((m) => (typeof m.content === "string" ? m.content : m.content.map((p) => (p.type === "text" ? p.text : ""))));
  return said.some((text) => text.includes("?")) ? "a question" : null;
}

/** `maxTotal` is the limit that is saved after this message was read. `aboutDiet` are the rules from eggs.ts and vegan.ts, "" if there is none. */
export function turnRules(userText: string, maxTotal: number | null, open: LeftOpen, ...aboutDiet: string[]): string {
  const rules = aboutDiet.filter(Boolean);
  const choice = delegatedChoice(userText);
  if (choice && open === "an order") {
    rules.push(
      "The user has left the choice to you, but the order on the screen already is your pick for what they asked before. Change it only if this message asks for something new: " +
        "for another dish instead, swap it; for one more dish, add one. Stay inside every limit above, and preview again. " +
        "If the message asks for nothing new, change nothing: say in one sentence that this is your pick, and ask for a clear yes to it.",
    );
  } else if (choice && !open) {
    rules.push(
      "The user has left the choice of the dish to you. Pick one yourself from what they named, add it and show the preview, without asking which one they want. " +
        "Ask only if the restaurant or the food they named isn't available: then offer one alternative and wait for their answer.",
    );
  } else if (choice === "free") {
    rules.push(
      "The user has left the choice to you. Don't ask them to choose again, and don't ask whether to add it. Do all of this in this reply: " +
        "(1) Pick one dish from the search results you have, or search again. It must be safe and inside every limit above. If a dish of the kind they asked for fits, take that (a dessert stays a dessert). Only if none fits, take the dish you offered them before, or else the closest other one. " +
        "(2) Add it, with as many portions as they asked for, and call preview_order. " +
        '(3) Say in one sentence what you picked and how it differs from what they asked for, for example "No dessert fits ₹150, so I picked Pani Puri, a snack.", and then show message_for_user. ' +
        'The only question is whether to place the order: "you pick" is not a yes to ordering. ' +
        'If no dish at all fits, add nothing. Say so once, name the closest dish and its price and what they can say to get it (for example "increase my budget to ₹184"), and end without a question.',
    );
  } else if (choice === "on a condition") {
    rules.push(
      "The user has left the choice to you on a condition: read it in their message. What they asked for is what they wrote themselves, not the ideas you gave them. " +
        "If a dish meets it and fits every limit above, pick the best one now, add it and call preview_order, without asking which one. " +
        "If no dish does, add nothing and offer nothing else. Say in one or two short sentences what isn't available and that they can tell you when they want something different. End without a question.",
    );
  }

  const said = budgetFromText(userText);
  if (said?.kind === "cap" && maxTotal != null && said.amount > maxTotal) {
    rules.push(
      `The user named ₹${said.amount}, but ₹${maxTotal} is saved for this order and they didn't clearly ask to raise it. Keep to ₹${maxTotal}. ` +
        `Say that once, and that "increase my budget to ₹${said.amount}" raises it.`,
    );
  }
  return rules.length ? `\n\nThis reply\n${rules.map((r) => `- ${r}`).join("\n")}` : "";
}
