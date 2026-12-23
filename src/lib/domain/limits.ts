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

/** Keep the order total separate from “₹200 each” or “no item above ₹200”. */
function separatePrices(text: string) {
  const prices: number[] = [];
  const collect = (_match: string, amount: string) => {
    if (Number(amount) > 0) prices.push(Number(amount));
    return ", ";
  };
  const rest = clean(text)
    .replace(/\b(?:no (?:dish|item|plate) (?:over|above|more than)|(?:per (?:dish|item|plate|person)|each) (?:under|max|at most)) (\d{1,6})\b/g, collect)
    .replace(/\b(?:(?:no more than|up to|less than|under|below|max|at most) )?(\d{1,6})(?: rupees| rs)? (?:each|apiece|per (?:dish|item|plate|piece|person|head))\b/g, collect)
    .replace(/\b(?:total|overall)(?: of| is| at|:)? (\d{2,6})\b/g, "budget $1")
    .replace(/\b(\d{2,6}) (?:total|overall)\b/g, "budget $1");
  return { rest, unit: prices.length ? Math.min(...prices) : undefined };
}

export function itemCapFromText(text: string) {
  const t = clean(text);
  if (HYPOTHETICAL.test(t) || /\b(?:remove|ignore|drop|forget|dont set|do not set)\b/.test(t)) return undefined;
  return separatePrices(text).unit;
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

/** "start over", "new order": the user drops the old request, its limits included. "Clear the cart" alone does not. */
export function asksToStartOver(userRequest: string | undefined): boolean {
  const t = clean(userRequest ?? "");
  if (t.includes("?")) return false;
  const starts = /^(?:(?:please|lets|ok|okay|yes|now|i want|start|place|a|an|another|can we) )*(?:start (?:over|again|afresh|fresh)|(?:new|fresh) order|naya order|phir se shuru)\b/;
  if (HYPOTHETICAL.test(t) || NEGATED.test(t)) return false;
  return partsOf(t).some((p) => starts.test(p) && !NOT_ASKING.test(p) && !/\bno (?:new|fresh|naya)\b/.test(p));
}
