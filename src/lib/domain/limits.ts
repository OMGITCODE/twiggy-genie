/**
 * What did the USER say about their budget? Read from their own words with plain
 * rules, so saving a cap never depends on the model remembering to pass it, and
 * raising or removing a cap needs a sentence that really asks for it.
 *
 *   "a dessert under 150"            -> cap 150       (can only make the limit tighter)
 *   "increase my budget to ₹200"     -> change to 200 (may raise it)
 *   "remove my budget"               -> remove it
 *   anything else                    -> nothing: the saved cap stays
 *     "suggest something else", "yes", "no change to budget",
 *     "remove the time limit" (not money), "remove the limit" (which one?)
 *
 * With several amounts in one message, a clear correction replaces what stood before it
 * ("under 300, actually 250 max"). Otherwise the lowest one counts, and it never raises a saved
 * cap: "I can spend 400 but no more than 300 total" is a cap of 300.
 *
 * When in doubt the cap stays. The worst that can happen then is one more question.
 * intent.ts decides which parts of a message are requests, questions or a "don't".
 */
import { OPENERS, clausesOf, isClearRequest, plain, type Clause } from "./intent";

export type BudgetWords = { kind: "cap" | "change"; amount: number } | { kind: "remove" } | null;

/** "Don't spend more than 300" is a cap, not a "don't": it is read as "max 300". */
const NOT_OVER = /\b(?:dont|do not|never|cant|cannot|shouldnt|should not|not|nothing)(?: (?:want|to|let|it|me|the|total|bill|spend|pay|afford|go|show|anything|cost|be|take|wait))* (?:more than|over|above|beyond|exceed|cross) (?=\d)/g;
/** "Half an hour" -> "30 minutes", "1.5 hours" -> "90 minutes", "aadhe ghante" -> "30 minutes": the rules below only know minutes. */
const HOUR = "(?:hours?|hrs?|ghant[ae])";
const inMinutes = (text: string) =>
  text
    .replace(new RegExp(String.raw`\b(?:an|one|1) ${HOUR} and a half\b|\bone and a half ${HOUR}\b`, "g"), "90 minutes")
    .replace(new RegExp(String.raw`\bhalf (?:an? )?${HOUR}\b|\ba+dh[ae] ${HOUR}\b`, "g"), "30 minutes")
    .replace(new RegExp(String.raw`\b(\d+(?:\.\d+)?) ?${HOUR}\b`, "g"), (_, hours: string) => `${Math.round(Number(hours) * 60)} minutes`)
    .replace(new RegExp(String.raw`\b(?:an|one|ek) ${HOUR}\b`, "g"), "60 minutes");
/** "₹1,500" -> "1500", so amounts are easy to match. A "no" before an amount corrects it, like "sorry": "under 300. No, 250." */
const clean = (text: string) =>
  inMinutes(plain(text.replace(/\bbudget[’']s\b/gi, "budget is")))
    // "a 300 rupee budget", "300-rupee", "300 bucks" and "I have ₹300" are all written "300 rupees"
    .replace(/(\d)[ -]?(?:rupees?|rupaye|rupay|bucks)\b/g, "$1 rupees").replace(/\b(have|got) (?:₹|rs\.?|inr) ?(\d+)\b/g, "$1 $2 rupees")
    .replace(/₹|\/-|\brs\.?(?=\s*\d)|\binr\b/g, " ")
    .replace(/\bactually,/g, "actually").replace(/\s+/g, " ").replace(/\bno, (?=\d)/g, "sorry ").replace(/\b(sorry|oops|wait|i meant?), (?=\d)/g, "$1 ").replace(NOT_OVER, "max ").trim();

// A number that is money, not "30 minutes", "2 plates" or "50%".
const MONEY = String.raw`\b(\d{2,6})(?!\d)(?!\s*(?:%|(?:min|mins|minutes?|hours?|hrs?|km|kms|stars?|am|pm|people|persons?|plates?|pieces?|pcs|items?|dish|dishes)\b))`;
// The spending limit. "Time limit" and "delivery limit" are about minutes.
const BUDGET = String.raw`(?:budget|spending|(?<!\b(?:time|delivery|eta) )(?:limit|cap))`;
const RAISE = String.raw`(?:increase|raise|extend|bump|change|update|set|make|badha\w*)(?: up| do)?`;
// Words around a request that don't change what it asks: "PLEASE remove THE TOTAL budget NOW".
const BEFORE = "(?:please|pls|ok|okay|fine|yes|haan|hey|genie|now|just|also|actually|lets|can (?:you|i|we)|could you|you can|i want to|i have|there is|theres)";
const OWN = "(?:the|my|our|this|that|any|a|new|old|total|max|maximum|overall|current|price|order|cart|mera|meri)";
const AFTER = "(?:please|pls|na|yaar|bhai|now|today|completely|this time|for (?:now|this|today|tonight)|i|just|show|add|order|get|give|find|suggest|lets|what|whats)";

const CHANGE = [
  // "increase my budget to 200", "raise the budget from 150 to 200", "make the limit 200". Not "no change budget 200".
  new RegExp(String.raw`(?<!\bno (?:budget )?)\b${RAISE}(?: ${OWN}| \d+)* ${BUDGET}\b(?:[^\d]*(?:\bfrom \d+ )?\b(?:to|upto)(?: about| around)? ?|(?: (?:limit|cap|is|at|as|of|ko|for (?:now|today|tonight|this order)))*[:= ]+)${MONEY}`),
  // "raise the total to 500", "make the total 500"
  new RegExp(String.raw`\b${RAISE}(?: ${OWN})* total(?: (?:to|at|upto))? (\d{3,6})\b`),
  // "my budget is now 200", "budget badha do 200", "budget 200 kar do"
  new RegExp(String.raw`\b${BUDGET}\b[^\d]*\b(?:now|badha\w*)(?: (?:at|to|is|do|ke|kar))* ?${MONEY}`),
  new RegExp(String.raw`\b${BUDGET}\b[^\d]*${MONEY}(?: (?:rupees|rupaye|rs|tak))* (?:kar do|kardo|karo|now)\b`),
  // "actually, make it under 300", "actually 300 max". Not "actually I want a dosa under 300": that corrects the dish.
  new RegExp(String.raw`\bactually(?: (?:make|keep|it|my|budget|is|can|be|lets|go|do|show|give|get|find|me|i|want|need|something|anything))* (?:under|below|within|up to|upto|max) ?${MONEY}`),
  new RegExp(String.raw`\bactually(?: (?:make|keep|it|lets|say))* ${MONEY} (?:max|maximum|at most)\b`),
];
// "I can spend up to 200", "you can go up to 200". It may raise a cap, but not next to a lower limit: "…but no more than 150".
const CAN_SPEND = new RegExp(String.raw`\bcan (?:spend|go|stretch|pay)\b(?: up| upto)?(?: to)? ?${MONEY}`);
// A new amount for the limit that was just named: "under 300, sorry, 250", "under 300, make it 350".
const CORRECTION = new RegExp(
  String.raw`\b(?:actually|sorry|oops|wait|i meant?|make (?:it|that))(?: (?:actually|make|keep|it|that|my|budget|is|to|at|only|lets|say|under|below|max))* ${MONEY}(?=$| (?:max|maximum|total|only|please|pls|instead|rupees|rs|is (?:fine|ok|okay))\b)`);
const AT_MOST = new RegExp(String.raw`\b(?:under|below|within|less than|cheaper than|up to|upto|max|maximum|at most|(?:not|no) more than)\b(?: of| is)? ?${MONEY}`);
const CAP = [
  AT_MOST,
  // "my budget is 300", "budget should be 300", "a 300 budget", "300 ka budget hai"
  new RegExp(String.raw`\b${BUDGET}\b(?: (?:of|is|at|hai|only|just|sirf|strictly|(?:should|will|would) be|for (?:everything|today|tonight|(?:the|this|my) (?:whole )?order))| ?[:=])* ?${MONEY}`),
  // "350 total budget", "350 is my limit"
  new RegExp(String.raw`${MONEY}(?: ?(?:rupees|rupaye|rs|bucks))?(?: (?:ka|is|hai|${OWN}))* (?:budget|limit|cap|max|maximum)\b`),
  // "keep the budget at 300", "limit it to 300". Here "limit" must be the verb, not "the time limit to 45".
  new RegExp(String.raw`\b(?:keep|restrict|stick|(?<!\b(?:${OWN}|time|delivery|eta|budget|spending|money) )(?:limit|cap))(?: (?:it|budget|spending|limit|cap|${OWN}))* (?:at|to) ${MONEY}`),
  new RegExp(String.raw`\b(?:only|just) (?:have|got|spend) ?${MONEY}|\bhave only ?${MONEY}`),
  // "I have 300 to spend", "I have 300 rupees", "mere paas 300 rupaye hain". Not "I have a 300 rupee coupon" or "I have 25 for dinner".
  new RegExp(String.raw`(?<!\bdo i )\b(?:have|got|mere paas)(?: (?:about|around|only|just|sirf))* ${MONEY}(?: (?:rupees|rs))? (?:to spend|left|with me|on me)\b`),
  new RegExp(String.raw`(?<!\bdo i )\b(?:have|got|mere paas)(?: (?:about|around|only|just|sirf))* ${MONEY} (?:rupees|rs)(?=$| (?:for|hai|hain)\b)`),
  new RegExp(String.raw`${MONEY}\s*(?:rupees|rupaye|rupay|rs)?\s*(?:ke andar|ke neeche|se kam|se neeche|se (?:zyada|jyada|upar) (?:nahi|nahin|mat)|tak|max|or less|or under)\b`),
];
// After "forget my budget" or "increase my budget": "make it 500", "500 is fine".
const NEW_AMOUNT = new RegExp(String.raw`\b(?:set|make|keep|put)(?: (?:it|that|this|to|at|a|new|one))* ?${MONEY}|${MONEY} (?:(?:is|will be|should be) )?(?:fine|ok|okay|enough|chalega)\b`);

/** No dish costs less, so a smaller number next to a real amount is a count or minutes: "under 500, up to 25 samosas". */
const CHEAPEST_DISH = 92;
/** "limit 45" or "deliver within 30" can be minutes, so a small number needs the word budget. */
const maybeMinutes = (amount: number, matched: string, part: string) =>
  amount < CHEAPEST_DISH && !/\b(budget|spending)\b/.test(matched) && (/\b(limit|cap|within|keep|restrict|stick)\b/.test(matched) || /\b(time|eta|deliver\w*|arriv\w*|reach\w*)\b/.test(part));

/** A request must be a whole part of the message: "remove my budget" counts, "forget the budget increase" doesn't. */
const request = (asks: string) => String.raw`^(?:${BEFORE} )*(?:${asks})(?=$| ${AFTER}\b)`;
/** `limit` names the limit in full ("spending limit"); `short` is what is clear after "remove" ("my budget"). */
const askToDrop = (limit: string, short: string) =>
  new RegExp(
    request(
      String.raw`(?:remove|forget|drop|ignore|hata do|hatao)(?: about)?(?: ${OWN})* (?:${short})(?: of \d+)?` +
        String.raw`|no (?:${limit})|(?:${OWN} )*(?:${short}) doesnt matter`,
    ) + String.raw`|\b(?:${short}) (?:ko )?(?:hata do|hatao)\b`,
  );
const LIMIT = "(?:limit|cap|restriction)s?";
const MONEY_LIMIT = String.raw`(?:budget|spending|price|money) (?:ki )?${LIMIT}|${LIMIT} on (?:${OWN} )*(?:budget|spending|price)|\d{3,} ${LIMIT}`;
const TIME_LIMIT = String.raw`(?:delivery time|delivery|time|eta) (?:ki )?${LIMIT}|${LIMIT} on (?:${OWN} )*(?:delivery time|delivery|time)`;
const DROP_BUDGET = askToDrop(MONEY_LIMIT, String.raw`${MONEY_LIMIT}|(?:\d+ )?budget`);
const DROP_TIME = askToDrop(TIME_LIMIT, TIME_LIMIT);
const RAISE_BUDGET = new RegExp(request(`${RAISE}(?: ${OWN})* ${BUDGET}`));
// Splits "don't add peanuts | budget 300" without a comma, but not "don't set my budget 300".
const BEFORE_BUDGET = new RegExp(String.raw`(?<!\b${RAISE}(?: ${OWN})*) (?=budget (?:(?:is|of|hai) )?\d)`);

// A price for each dish: "₹200 each", "no item above ₹200", "every dish under 200", "per-dish limit 200".
const LIMITED = "(?:under|below|less than|within|up to|upto|max|maximum|at most|(?:no|not) more than)(?: of)?";
const UNIT = "(?:dish|item|plate|piece|person|head)";
const EACH = `(?:each|apiece|per ${UNIT})`;
const ITEM_CAP = [
  new RegExp(String.raw`\bno (?:single )?${UNIT} (?:over|above|more than|costlier than) (\d{2,6})\b`, "g"),
  new RegExp(String.raw`\b(?:each|every|per)[ -]?${UNIT}?(?: (?:should|must|can|to|be|cost|is))* ${LIMITED} (\d{2,6})\b`, "g"),
  new RegExp(String.raw`\b(?:each|per)[ -]${UNIT} (?:limit|cap|price|budget)(?: (?:of|is|to|at|now))* (\d{2,6})\b`, "g"),
  new RegExp(String.raw`\b(?:${LIMITED}|${BUDGET}(?: (?:of|is|to|at|now))*) (\d{2,6})(?: rupees| rs)? ${EACH}\b(?! of\b)`, "g"),
];
// Without a word like "under", "is 150 each" is what it costs.
const BARE_EACH = new RegExp(String.raw`(?<!\b(?:is|are|was|were|its|theyre|at|for|costs?|costing) )\b(\d{2,6})(?: rupees| rs)? ${EACH}\b(?! of\b)`, "g");
// "2 each" and "two of each" are how many, not how much: a dish can be ordered 50 times, and none is that cheap.
const QUANTITY = /\b(?:[1-4]?\d|50|an?|one|two|three|four|five|six|seven|eight|nine|ten)(?: (?:plates?|pieces?|portions?|servings?))?(?: of)? each\b(?: of\b)?/g;
const TOTAL = /\b(?:total|overall)(?: of| is| at| should be| must be|:)? (\d{2,6})\b|\b(\d{2,6}) (?:in )?(?:total|overall)\b/;
// "Total 350" is a limit, but "the total is 450" and "yes, total 450, place it" only repeat what the order costs.
const REPORTS = /\b(?:is|are|was|were|it|its|thats?|this|you|so|see|got|paid|spent|comes?|came|costs?|makes?|says?|said|shows?|hai|ok|okay|yes|yeah|fine|right|correct|place|confirm)\b/;
const REACTS = /^(?:(?:yes|yeah|yep|yup|haan|ok|okay|sure|got it|great|perfect|nice|cool|fine|right|correct|alright|thanks|thank you|hmm|theek hai|(?:sounds|looks) good|too (?:much|expensive|high)) ?)+$|^(?:(?:please|now) )*(?:place|confirm|go ahead|proceed|check ?out)(?: (?:with|it|this|that|the|my|order))*(?: please| now)?$/;
// "A pizza under 300" is about one dish. "Keep it under 300", "dinner under 300" and "under 300" are about the whole order.
const WHOLE_ORDER = /\b(?:it|this|that|everything|all|total|overall|budget|limit|cap|spend\w*|pay|go|keep|stay|stick|(?:the|my|this|whole) order|cart|bill|meal|dinner|lunch|breakfast|food|something|anything|price|costs?)\b/;
// "Under 300, each dish" and "for each person, under 300" are one thought.
const EACH_AFTER = new RegExp(`, (?=(?:for )?${EACH}(?: ${UNIT})?(?:[.,!?;]|$))`, "g");
const EACH_BEFORE = new RegExp(`((?:^|[.,!?;] )(?:for )?${EACH}(?: ${UNIT})?),`, "g");

/** A message is read part by part, so "no peanuts" or "2 each" can't change what "budget 300" means. */
const partsOf = (text: string) => clausesOf(clean(text).replace(EACH_AFTER, " ").replace(EACH_BEFORE, "$1"));

/** Takes the price per dish out of the parts, so "₹200 each, total 500" is two limits. */
function separatePrices(clauses: Clause[]) {
  const prices: number[] = [];
  const collect = (least: number) => (match: string, amount: string) => {
    if (Number(amount) < least) return match;
    prices.push(Number(amount));
    return " ";
  };
  let rest = clauses.map((c) => {
    if (c.kind === "question") return c;
    const text = ITEM_CAP.reduce((left, pattern) => left.replace(pattern, collect(20)), c.text);
    return { ...c, text: (c.asked ? text : text.replace(BARE_EACH, collect(51))).replace(QUANTITY, " ") };
  });
  // An "each" that is still there makes the amount next to it unclear, but only in its own part.
  rest = rest.filter((c) => !new RegExp(`\\b${EACH}\\b`).test(c.text)).map((c) => ({ ...c, text: c.text.replace(/\s+/g, " ").trim() }));
  return { rest, prices };
}

/** Does this part only say what the order costs? "The total is 450", or "total 450" next to nothing but "yes" or "place it". */
function repeatsTheTotal(c: Clause, all: Clause[]): boolean {
  if (!TOTAL.test(c.text)) return false;
  const others = all.filter((o) => o !== c);
  return c.asked || c.kind === "question" || REPORTS.test(c.text) || (others.length > 0 && others.every((o) => REACTS.test(o.text)));
}

/** An amount in the message, and what it does to the limit. `corrects` means it is about the amount before it. */
type Amount = { amount: number; how: "cap" | "can" | "change" | "correction"; corrects: boolean; forOneDish: boolean };

function amountsIn(c: Clause, reopens: boolean, isTotal: boolean): Amount[] {
  const found: (Amount & { at: number })[] = [];
  let text = c.text.replace(DROP_BUDGET, "").replace(RAISE_BUDGET, "");
  /** What was read is blanked out, so the 400 in "increase my 400 budget to 500" isn't read again as a limit. */
  const read = (how: Amount["how"], patterns: RegExp[], least = 20) => {
    for (const pattern of patterns) {
      text = text.replace(new RegExp(pattern, "g"), (match: string, ...groups: unknown[]) => {
        const amount = Number(groups.find(Boolean));
        const at = groups.at(-2) as number;
        if (amount < least || maybeMinutes(amount, match, c.text)) return match;
        const forOneDish = pattern === AT_MOST && /\w/.test(text.slice(0, at)) && !WHOLE_ORDER.test(c.text);
        found.push({ amount, how, at, forOneDish, corrects: how === "correction" || match.startsWith("actually") });
        return " ".repeat(match.length);
      });
    }
  };
  if (isClearRequest(c)) {
    read("change", reopens ? [...CHANGE, NEW_AMOUNT] : CHANGE);
    read("can", [CAN_SPEND]);
    read("correction", [CORRECTION], CHEAPEST_DISH);
  }
  // "Don't add peanuts budget 300": only what follows the "don't" is a limit.
  for (const part of text.split(BEFORE_BUDGET)) if (/\b(?:dont|do not|never)\b/.test(part)) text = text.replace(part, " ".repeat(part.length));
  read("cap", CAP);
  if (isTotal) read("cap", [TOTAL], CHEAPEST_DISH);
  return found.sort((a, b) => a.at - b.at);
}

/** The limit on the whole order and the price per dish, from all parts of the message together. */
function limitsIn(clauses: Clause[]): { total: BudgetWords; each?: number } {
  const { rest, prices } = separatePrices(clauses);
  const clear = rest.filter(isClearRequest).map((c) => c.text);
  const drops = clear.some((t) => DROP_BUDGET.test(t));
  // After "forget my budget" or "increase my budget", the new amount can come separately: "…500 is fine".
  const reopens = drops || clear.some((t) => RAISE_BUDGET.test(t));
  const all = rest.filter((c) => c.kind !== "question").flatMap((c) => amountsIn(c, reopens, prices.length ? !c.asked : !repeatsTheTotal(c, rest)));
  const amounts = all.some((a) => a.amount >= CHEAPEST_DISH) ? all.filter((a) => a.amount >= CHEAPEST_DISH) : all;

  // "A pizza under 300, total 500" has two separate limits. "A pizza under 300 and a dessert under 150" may cost 450 together.
  const dishes = amounts.filter((a) => a.forOneDish).map((a) => a.amount);
  const whole = amounts.filter((a) => !a.forOneDish);
  const separate = dishes.length > 1 || (dishes.length > 0 && whole.some((a) => !a.corrects));
  const each = separate && whole.every((a) => a.how === "cap") ? [...prices, Math.max(...dishes)] : prices;

  let limit: { amount: number; mayRaise: boolean } | undefined;
  if (separate && whole.every((a) => a.corrects)) limit = { amount: dishes.reduce((sum, price) => sum + price), mayRaise: false };
  for (const { amount, how } of separate ? whole : amounts) {
    if (how === "correction" && !limit) continue; // "make it 250" corrects nothing here
    if (how === "change" || how === "correction") limit = { amount, mayRaise: true };
    else if (!limit || amount < limit.amount) limit = { amount, mayRaise: how === "can" || (how === "cap" && amounts.some((a) => a.how === "change")) };
    else if (amount === limit.amount && how === "can") limit.mayRaise = true; // "400 max, I can spend 400"
  }
  return {
    total: limit ? { kind: limit.mayRaise || reopens ? "change" : "cap", amount: limit.amount } : drops ? { kind: "remove" } : null,
    each: each.length ? Math.min(...each) : undefined,
  };
}

export function itemCapFromText(text: string): number | undefined {
  // "Remove the 200 each limit" names a price to drop it.
  return limitsIn(partsOf(text).filter((c) => !/\b(?:remove|ignore|drop|forget|dont|do not)\b/.test(c.text))).each;
}

// In a question only the user's own budget counts: "does it fit my budget of 300?". "Is the total under 500?" sets nothing.
const OWN_BUDGET = [new RegExp(String.raw`\bbudget of ?${MONEY}`), new RegExp(String.raw`${MONEY}(?: (?:rupees|rupaye|rs))? budget\b`)];

export function budgetFromText(text: string): BudgetWords {
  const parts = partsOf(text);
  const { total } = limitsIn(parts);
  if (total) return total;
  const asked = parts.filter((c) => c.kind === "question").map((c) => c.text).join(". ");
  const own = Number(OWN_BUDGET.map((pattern) => asked.match(pattern)?.[1]).find(Boolean));
  return own ? { kind: "cap", amount: own } : null;
}

/** Do the user's words clearly ask for THIS higher cap (or, with null, for no cap)? */
export function asksToRaiseBudget(userRequest: string | undefined, next: number | null): boolean {
  const said = budgetFromText(userRequest ?? "");
  return next === null ? said?.kind === "remove" : said?.kind === "change" && said.amount === next;
}

/** Same idea for the price per dish: "make it 250 each", "remove the per-dish limit". */
export function asksToRaiseItemCap(userRequest: string | undefined, next: number | null): boolean {
  const requests = partsOf(userRequest ?? "").filter(isClearRequest).map((c) => c.text);
  if (next === null) {
    const removal = [String.raw`\b(?:remove|forget|drop|ignore)\b`, String.raw`\b(?:each|per[ -]${UNIT})\b`, String.raw`\b(?:limit|cap|price|budget)\b`].map((words) => new RegExp(words));
    return requests.some((t) => removal.every((words) => words.test(t)));
  }
  const t = requests.join(", ");
  return itemCapFromText(t) === next && new RegExp(String.raw`\b(?:${RAISE}|now|actually|instead|can (?:spend|go|pay)|(?:is|are) (?:fine|ok|okay))\b`).test(t);
}

// The user's own plans and what the app says are not wishes: "I'll be home in 40 minutes", "my guests arrive in 40 minutes", "it says 20 minutes".
const NOT_A_DEADLINE = new RegExp(
  String.raw`\b(?:ill|i will|we will)(?! (?:wait|take|have|need)\b)|\b(?:im|i am|we are)(?! (?:looking|hoping|ok|okay|fine|good|happy)\b)|\b(?:leave|leaving|meeting|class)\b|` +
    String.raw`^${OPENERS}(?:(?:itll|theyll|youll|thatll)|(?:it|that|this|they|you|(?:the|your|my|our) \w+) (?:will|is|was|says?|said|shows?|showed|takes?|took|promised|arrives?|comes?|delivers?))\b`,
);
// Only delivery words before the minutes: "can you deliver in 20 minutes?" asks if that is possible. "Can you get me pizza in 20 minutes?" names food, so it is a wish.
const ASKS_IF_POSSIBLE = new RegExp(String.raw`^${OPENERS}(?:can|could|will|would|do|does|is|are|any|which|who|possible)\b`);
const ONLY_DELIVERY = new RegExp(
  String.raw`^${OPENERS}(?:(?:which|who|restaurants?|places?|can|could|will|would|do|does|is|are|there|any|you|i|we|they|that|it|this|them|here|home|me|us|to|my|the|our|order|office|` +
    String.raw`deliver\w*|arriv\w*|reach\w*|com(?:e|es|ing)|get|have|bring|send|expect|be|make|guarantee|promise|possible|really|still|in|within|under|by|before|around|about|max|at most|less than|\d+ to) )*\d+ ?(?:min|mins|minutes?)\b`,
);
const asksWhen = (c: Clause) => c.kind === "question" || ((c.asked || ASKS_IF_POSSIBLE.test(c.text)) && (ONLY_DELIVERY.test(c.text) || /\bis it possible\b/.test(c.text)));
/** Does this part say when the user wants the food? Saving a time limit, raising it and Genie's search all use this one rule. */
const isDeadline = (c: Clause) => c.kind === "request" && !asksWhen(c) && !/\b(?:if|agar)\b/.test(c.text) && !NOT_A_DEADLINE.test(c.text);

/** The latest delivery the user asks for: "within 30 minutes". */
export function etaCapFromText(text: string): number | undefined {
  for (const { text: part } of partsOf(text).filter(isDeadline)) {
    const said = part.match(/\b(?:within|in|under|at most|max|less than|up to) (?:the )?(?:next )?(\d{1,3}) ?(?:min|mins|minutes?)\b/) ?? part.match(/\b(\d{1,3}) ?(?:min|mins|minutes?) (?:mein|ke andar)\b/);
    const minutes = Number(said?.[1]);
    if (minutes > 0) return minutes;
  }
}

/** Same idea as the budget, for the delivery time: "45 minutes is fine", "increase the time limit to 45", "remove the time limit". */
export function asksToRelaxEta(userRequest: string | undefined, next: number | null): boolean {
  const requests = partsOf(userRequest ?? "").filter(isClearRequest);
  if (next === null) return requests.some((c) => new RegExp(String.raw`${DROP_TIME.source}|\bno (?:rush|hurry)\b|\btake your time\b`).test(c.text));
  const newLimit = new RegExp(String.raw`\b(?:${TIME_LIMIT})\b[^\d]*(?:\bfrom \d+ to )?\b${next}\b`);
  const minutes = new RegExp(String.raw`\b${next} ?(?:min|mins|minutes?)\b`);
  return requests.some((c) => newLimit.test(c.text) || (isDeadline(c) && minutes.test(c.text)));
}

const numbersIn = (clauses: Clause[]) => clauses.flatMap((c) => c.text.match(/\d+/g) ?? []).map(Number);
/** Every number that could be a limit, for wording the patterns above don't know: "I've got 150 bucks", "20 minute delivery". */
export const statedNumbers = (text: string) => ({
  money: numbersIn(separatePrices(partsOf(text)).rest.filter((c, _, all) => c.kind !== "question" && !repeatsTheTotal(c, all))),
  minutes: numbersIn(partsOf(text).filter(isDeadline)),
});

/** Did the user only ASK about this many minutes? Then it is not a limit, whichever tool the model puts it in. */
export function onlyAsksAboutMinutes(text: string, minutes: number): boolean {
  const mentions = partsOf(text).filter((c) => numbersIn([c]).includes(minutes));
  return mentions.length > 0 && mentions.every(asksWhen);
}

const STARTS_OVER = new RegExp(
  `^(?:(?:please|pls|lets|let me|ok|okay|yes|now|so|then|just|actually|hey|genie|(?:i )?want|id like|i would like|(?:can|could|may|shall) (?:we|i|you)|to|start|place|make|a|an|another) )*` +
    `(?:start (?:over|again|afresh|fresh|from scratch)|restart(?: (?:the|my|our|this) (?:order|cart))?(?! (?:the|my|our|this)\\b)|(?:new|fresh) order|naya order|phir se shuru)\\b`,
);
const LIMIT_WORD = /\b(?:budget|spending|price|limits?|cap|restrictions?|rules?|diet|allerg\w*|preferences?|delivery time|everything else)\b/;
const CART_WORD = /\b(?:cart|items?|(?:re)?start)\b/;
const CLEARS = /\b(?:clear(?:ing)?|empty(?:ing)?|reset(?:ting)?|delet(?:e|ing)|los(?:e|ing)|restart|start (?:over|again|afresh|fresh|from scratch|(?:an? )?(?:new|another)))\b/;
/** "Don't start over", "don't clear my cart", "keep the items": they stay, even if a model wants to remove them. "Don't reset my budget" is not about them. */
export const asksToKeepCart = (userRequest: string | undefined): boolean =>
  partsOf(userRequest ?? "").some((c) =>
    c.kind === "no"
      ? CLEARS.test(c.text) && (CART_WORD.test(c.text) || !LIMIT_WORD.test(c.text))
      : c.kind === "request" && /\bkeep (?:\w+ ){0,5}(?:cart|items?)$/.test(c.text) && !LIMIT_WORD.test(c.text));
/** "Start over, same budget", "…but don't remove the peanut restriction": only the items go. "Keep the budget at 500" is a new limit instead. */
export const asksToKeepLimits = (userRequest: string | undefined): boolean =>
  partsOf(userRequest ?? "").some((c) => LIMIT_WORD.test(c.text) &&
    (c.kind === "no"
      ? /\b(?:chang|touch|remov|drop|forget|los|clear|reset|delet)\w*\b/.test(c.text)
      : c.kind === "request" && /\b(?:keep|same|still|stays?|remains?|remember|leave(?! out)|wahi)\b/.test(c.text) && !/\d/.test(c.text)));

/**
 * "start over", "new order": the user drops the old request, its limits included. "Clear the
 * cart" alone does not. Genie empties the cart on these words, so the part of the message must
 * begin with the request: "where is my new order?" doesn't.
 */
export function asksToStartOver(userRequest: string | undefined): boolean {
  // "Start over, but don't clear my cart" is unclear, so nothing is cleared.
  return !asksToKeepCart(userRequest) && partsOf(userRequest ?? "").some((c) => isClearRequest(c) && STARTS_OVER.test(c.text));
}
