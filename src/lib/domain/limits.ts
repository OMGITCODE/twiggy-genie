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
 * When in doubt the cap stays. The worst that can happen then is one more question.
 * intent.ts decides which parts of a message are requests, questions or a "don't".
 */
import { OPENERS, clausesOf, isClearRequest, plain, type Clause } from "./intent";

export type BudgetWords = { kind: "cap" | "change"; amount: number } | { kind: "remove" } | null;

/** "Don't spend more than 300" is a cap, not a "don't": it is read as "max 300". */
const NOT_OVER = /\b(?:dont|do not|never|cant|cannot|shouldnt|should not|not|nothing)(?: (?:want|to|spend|pay|afford|go|show|me|anything|cost|be|take|wait))* (?:more than|over|above|beyond|exceed|cross) (?=\d)/g;
/** "₹1,500" -> "1500", so amounts are easy to match. */
const clean = (text: string) =>
  plain(text.replace(/\bbudget[’']s\b/gi, "budget is")).replace(/₹|\/-|\brs\.?(?=\s*\d)|\binr\b/g, " ")
    .replace(/\bactually,/g, "actually").replace(/\s+/g, " ").replace(NOT_OVER, "max ").trim();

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
  // "my budget is now 200", "budget badha do 200", "budget 200 kar do"
  new RegExp(String.raw`\b${BUDGET}\b[^\d]*\b(?:now|badha\w*)(?: (?:at|to|is|do|ke|kar))* ?${MONEY}`),
  new RegExp(String.raw`\b${BUDGET}\b[^\d]*${MONEY}(?: (?:rupees|rupaye|rs|tak))* (?:kar do|kardo|karo|now)\b`),
  // "I can spend up to 200", "you can go up to 200"
  new RegExp(String.raw`\bcan (?:spend|go|stretch|pay)\b(?: up| upto)?(?: to)? ?${MONEY}`),
  // "actually, make it under 300". Not "actually I want a dosa under 300": that corrects the dish.
  new RegExp(String.raw`\bactually(?: (?:make|keep|it|my|budget|is|can|be|lets|go|do|show|give|get|find|me|i|want|need|something|anything))* (?:under|below|within|up to|upto|max) ?${MONEY}`),
];
const CAP = [
  new RegExp(String.raw`\b(?:under|below|within|less than|cheaper than|up to|upto|max|maximum|at most|(?:not|no) more than)\b(?: of| is)? ?${MONEY}`),
  // "my budget is 300", "budget should be 300", "a 300 budget", "300 ka budget hai"
  new RegExp(String.raw`\b${BUDGET}\b(?: (?:of|is|at|hai|only|just|sirf|strictly|(?:should|will|would) be|for (?:everything|today|tonight|(?:the|this|my) (?:whole )?order))| ?[:=])* ?${MONEY}`),
  // "350 total budget", "350 is my limit"
  new RegExp(String.raw`${MONEY}(?: ?(?:rupees|rupaye|rs|bucks))?(?: (?:ka|is|hai|${OWN}))* (?:budget|limit|cap|max|maximum)\b`),
  // "keep the budget at 300", "limit it to 300". Here "limit" must be the verb, not "the time limit to 45".
  new RegExp(String.raw`\b(?:keep|restrict|stick|(?<!\b(?:${OWN}|time|delivery|eta|budget|spending|money) )(?:limit|cap))(?: (?:it|budget|spending|limit|cap|${OWN}))* (?:at|to) ${MONEY}`),
  new RegExp(String.raw`\b(?:only|just) (?:have|got|spend) ?${MONEY}|\bhave only ?${MONEY}`),
  new RegExp(String.raw`${MONEY}\s*(?:rupees|rupaye|rupay|rs)?\s*(?:ke andar|ke neeche|se kam|se neeche|se (?:zyada|jyada|upar) (?:nahi|nahin|mat)|tak|max|or less|or under)\b`),
];
// After "forget my budget" or "increase my budget": "make it 500", "500 is fine".
const NEW_AMOUNT = new RegExp(String.raw`\b(?:set|make|keep|put)(?: (?:it|that|this|to|at|a|new|one))* ?${MONEY}|${MONEY} (?:(?:is|will be|should be) )?(?:fine|ok|okay|enough|chalega)\b`);

/** "limit 45" or "deliver within 30" can be minutes: no dish costs under ₹92, so a small number needs the word budget. */
const maybeMinutes = (amount: number, matched: string, part: string) =>
  amount <= 90 && !/\b(budget|spending)\b/.test(matched) && (/\b(limit|cap|within|keep|restrict|stick)\b/.test(matched) || /\b(time|eta|deliver\w*|arriv\w*|reach\w*)\b/.test(part));

const firstAmount = (patterns: RegExp[], parts: string[]): number | null => {
  for (const pattern of patterns) {
    for (const part of parts) {
      const m = part.match(pattern);
      const amount = Number(m?.slice(1).find(Boolean));
      if (m && amount >= 20 && !maybeMinutes(amount, m[0], part)) return amount;
    }
  }
  return null;
};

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
const TOTAL = /\b(?:total|overall)(?: of| is| at|:)? (\d{2,6})\b|\b(\d{2,6}) (?:in )?(?:total|overall)\b/g;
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
  // Next to a price per dish, "total 500" is a limit too. Alone it can be a fact: "the total is 450".
  if (prices.length) rest = rest.map((c) => (c.asked || c.kind === "question" ? c : { ...c, text: c.text.replace(TOTAL, (_, before, after) => `budget ${before ?? after}`) }));
  return {
    // An "each" that is still there makes the amount next to it unclear, but only in its own part.
    rest: rest.filter((c) => !new RegExp(`\\b${EACH}\\b`).test(c.text)).map((c) => ({ ...c, text: c.text.replace(/\s+/g, " ").trim() })),
    unit: prices.length ? Math.min(...prices) : undefined,
  };
}

export function itemCapFromText(text: string): number | undefined {
  // "Remove the 200 each limit" names a price to drop it.
  return separatePrices(partsOf(text).filter((c) => !/\b(?:remove|ignore|drop|forget|dont|do not)\b/.test(c.text))).unit;
}

// In a question only the user's own budget counts: "does it fit my budget of 300?". "Is the total under 500?" sets nothing.
const OWN_BUDGET = [new RegExp(String.raw`\bbudget of ?${MONEY}`), new RegExp(String.raw`${MONEY}(?: (?:rupees|rupaye|rs))? budget\b`)];

export function budgetFromText(text: string): BudgetWords {
  const { rest } = separatePrices(partsOf(text));
  const requests = rest.filter(isClearRequest).map((c) => c.text);

  const change = firstAmount(CHANGE, requests);
  if (change != null) return { kind: "change", amount: change };

  const drops = requests.some((p) => DROP_BUDGET.test(p));
  if (drops || requests.some((p) => RAISE_BUDGET.test(p))) {
    // The new amount can come separately: "Forget my budget, 500 is fine".
    const next = firstAmount([...CAP, NEW_AMOUNT], requests.map((p) => p.replace(DROP_BUDGET, "").replace(RAISE_BUDGET, "")));
    if (next != null) return { kind: "change", amount: next };
    if (drops) return { kind: "remove" };
  }

  const said = rest.filter((c) => !DROP_BUDGET.test(c.text));
  const pieces = said.filter((c) => c.kind !== "question").flatMap((c) => c.text.split(BEFORE_BUDGET));
  const cap = firstAmount(CAP, pieces.filter((p) => !/\b(?:dont|do not|never)\b/.test(p))) ?? firstAmount(OWN_BUDGET, said.filter((c) => c.kind === "question").map((c) => c.text));
  return cap == null ? null : { kind: "cap", amount: cap };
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
    const minutes = Number(part.match(/\b(?:within|in|under|at most|max|less than|up to) (\d{1,3}) ?(?:min|mins|minutes?)\b/)?.[1]);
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
  money: numbersIn(separatePrices(partsOf(text)).rest.filter((c) => c.kind !== "question")),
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
