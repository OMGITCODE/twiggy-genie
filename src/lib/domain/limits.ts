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
 */
export type BudgetWords = { kind: "cap" | "change"; amount: number } | { kind: "remove" } | null;

/** "Don't spend more than 300" is a cap, not a "don't": it is read as "max 300". */
const NOT_OVER = /\b(?:dont|do not|never|cant|cannot|should not|not|nothing)(?: (?:want|to|spend|pay|afford|go|show|me|anything))* (?:more than|over|above|beyond|exceed|cross) (?=\d)/g;
/** "₹1,500" -> "1500", so amounts are easy to match. */
const clean = (text: string) =>
  text.toLowerCase().replace(/\bbudget[’']s\b/g, "budget is").replace(/[’']/g, "").replace(/(\d),(?=\d)/g, "$1").replace(/₹|\brs\.?(?=\s*\d)|\binr\b/g, " ")
    .replace(/\bactually,/g, "actually").replace(/\n+/g, ". ").replace(/\s+/g, " ").replace(NOT_OVER, "max ").trim();

/** A message is read part by part, so "no peanuts" can't change what "budget 300" means. */
const partsOf = (t: string) => t.split(/[.,!?;&]| - | (?:and|but|then|so|because|with|aur|lekin) /).map((p) => p.trim()).filter(Boolean);

const HYPOTHETICAL = /\b(what if|should i|would it)\b/;
const PER_DISH = /\b(each|apiece|per (dish|item|plate|piece|person|head))\b/;
// Checked on the whole message: "don't, under any circumstances, remove my budget".
const NEGATED = /\b(dont|do not|never|not|cant|cannot|mat|without changing)\b/;
// Checked on each part: "no need to raise my budget to 500", "why did you remove my budget?".
const NOT_ASKING = /\b(if|agar|why|how (?:do|can|to)|did (?:you|i)|no need|no reason|nahi|nahin)\b/;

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
  new RegExp(String.raw`\b${BUDGET}\b(?: (?:of|is|at|hai|only|just|sirf|strictly|(?:should|will|would) be)| ?[:=])* ?${MONEY}`),
  new RegExp(String.raw`${MONEY}(?: (?:rupees|rupaye|rs))?(?: ka)? budget\b`),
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
// Without a word like "under", "2 each" is how many (a dish can be ordered 50 times), and "is 150 each" is what it costs.
const BARE_EACH = new RegExp(String.raw`(?<!\b(?:is|are|was|were|its|theyre|at|for|costs?|costing) )\b(\d{2,6})(?: rupees| rs)? ${EACH}\b(?! of\b)`, "g");

/** Splits a message into the price per dish and the rest, so "₹200 each, total 500" is two limits. */
function separatePrices(text: string) {
  const t = clean(text);
  const prices: number[] = [];
  const collect = (least: number) => (match: string, amount: string) => {
    if (Number(amount) < least) return match;
    prices.push(Number(amount));
    return ", ";
  };
  let rest = ITEM_CAP.reduce((left, pattern) => left.replace(pattern, collect(20)), t);
  if (!t.includes("?")) {
    rest = rest.replace(BARE_EACH, collect(51));
    // Next to a price per dish, "total 500" is a limit too. Alone it can be a fact: "the total is 450".
    if (prices.length) rest = rest.replace(/\b(?:total|overall)(?: of| is| at|:)? (\d{2,6})\b|\b(\d{2,6}) (?:in )?(?:total|overall)\b/g, (_, before, after) => `budget ${before ?? after}`);
  }
  return { rest, unit: prices.length ? Math.min(...prices) : undefined };
}

export function itemCapFromText(text: string): number | undefined {
  const t = clean(text);
  if (HYPOTHETICAL.test(t) || /\b(?:remove|ignore|drop|forget|dont|do not)\b/.test(t)) return undefined;
  return separatePrices(t).unit;
}

export function budgetFromText(text: string): BudgetWords {
  const { rest: t } = separatePrices(text);
  if (!t || HYPOTHETICAL.test(t) || PER_DISH.test(t)) return null;
  const parts = partsOf(t);
  const requests = NEGATED.test(t) ? [] : parts.filter((p) => !NOT_ASKING.test(p));

  const change = firstAmount(CHANGE, requests);
  if (change != null) return { kind: "change", amount: change };

  const drops = requests.some((p) => DROP_BUDGET.test(p));
  if (drops || requests.some((p) => RAISE_BUDGET.test(p))) {
    // The new amount can come separately: "Forget my budget, 500 is fine".
    const next = firstAmount([...CAP, NEW_AMOUNT], requests.map((p) => p.replace(DROP_BUDGET, "").replace(RAISE_BUDGET, "")));
    if (next != null) return { kind: "change", amount: next };
    if (drops) return { kind: "remove" };
  }

  const pieces = parts.filter((p) => !DROP_BUDGET.test(p)).flatMap((p) => p.split(BEFORE_BUDGET));
  const cap = firstAmount(CAP, pieces.filter((p) => !/\b(?:dont|do not|never)\b/.test(p)));
  return cap == null ? null : { kind: "cap", amount: cap };
}

/** Do the user's words clearly ask for THIS higher cap (or, with null, for no cap)? */
export function asksToRaiseBudget(userRequest: string | undefined, next: number | null): boolean {
  const said = budgetFromText(userRequest ?? "");
  return next === null ? said?.kind === "remove" : said?.kind === "change" && said.amount === next;
}

/** Same idea for the price per dish: "make it 250 each", "remove the per-dish limit". */
export function asksToRaiseItemCap(userRequest: string | undefined, next: number | null): boolean {
  const t = clean(userRequest ?? "");
  if (HYPOTHETICAL.test(t) || NEGATED.test(t) || NOT_ASKING.test(t)) return false;
  if (next === null) return [String.raw`\b(?:remove|forget|drop|ignore)\b`, String.raw`\b(?:each|per[ -]${UNIT})\b`, String.raw`\b(?:limit|cap|price|budget)\b`].every((words) => new RegExp(words).test(t));
  return itemCapFromText(t) === next && new RegExp(String.raw`\b(?:${RAISE}|now|actually|instead|can (?:spend|go|pay)|(?:is|are) (?:fine|ok|okay))\b`).test(t);
}

/** Same idea for the delivery-time limit: "45 minutes is fine", "increase the time limit to 45", "remove the time limit". */
export function asksToRelaxEta(userRequest: string | undefined, next: number | null): boolean {
  const t = clean(userRequest ?? "");
  if (HYPOTHETICAL.test(t) || NEGATED.test(t)) return false;
  const asks =
    next === null
      ? new RegExp(String.raw`${DROP_TIME.source}|\bno (?:rush|hurry)\b|\btake your time\b`)
      : new RegExp(String.raw`\b${next} ?(?:min|mins|minutes?)\b|\b(?:${TIME_LIMIT})\b[^\d]*(?:\bfrom \d+ to )?\b${next}\b`);
  return partsOf(t).some((p) => !NOT_ASKING.test(p) && asks.test(p));
}

// "Will it arrive in 20 minutes?" asks for a fact. "Do you have pizza in 30 minutes?" is still a request.
const ASKS_FACT = /^(?:(?:so|and|but|ok|okay|hey|genie) )*(?:will|is (?!there)|are (?!there)|was|were|does|did|has|had|how|why|when|which|should|(?:can|could) it)\b/;
const ABOUT_ME = /\b(?:ill|i will|im|i am|we will|leave|meeting|class)\b/; // "I'll be home in 40 minutes"

/** The latest delivery the user asks for: "within 30 minutes". */
export function etaCapFromText(text: string): number | undefined {
  for (const part of partsOf(clean(text))) {
    const minutes = Number(part.match(/\b(?:within|in|under|at most|max|less than|up to) (\d{1,3}) ?(?:min|mins|minutes?)\b/)?.[1]);
    if (minutes > 0 && ![ASKS_FACT, ABOUT_ME, NOT_ASKING, NEGATED].some((rule) => rule.test(part))) return minutes;
  }
}

/**
 * "start over", "new order": the user drops the old request, its limits included. "Clear the
 * cart" alone does not. Genie empties the cart on these words, so the part of the message must
 * begin with the request: "where is my new order?" doesn't.
 */
export function asksToStartOver(userRequest: string | undefined): boolean {
  const t = clean(userRequest ?? "");
  const polite = "(?:can|could|may|shall) (?:we|i|you)";
  const starts = new RegExp(
    `^(?:(?:please|pls|lets|let me|ok|okay|yes|now|just|actually|hey|genie|i want|id like|i would like|${polite}|to|start|place|make|a|an|another) )*(?:start (?:over|again|afresh|fresh)|(?:new|fresh) order|naya order|phir se shuru)\\b`,
  );
  if (HYPOTHETICAL.test(t) || NEGATED.test(t)) return false;
  // Sentence by sentence, because "Start over. Do you have pizza?" has a question only in its second half.
  return (t.match(/[^.!?;]+[.!?;]*/g) ?? []).some((sentence) =>
    partsOf(sentence).some((p) => starts.test(p) && !NOT_ASKING.test(p) && (!sentence.includes("?") || new RegExp(`\\b${polite}\\b`).test(p))),
  );
}
