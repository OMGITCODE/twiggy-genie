/**
 * What did the USER say about their budget? Read from their own words with plain
 * rules, so saving a cap never depends on the model remembering to pass it, and
 * raising a cap needs a sentence that really asks for it.
 *
 *   "a dessert under 150"            -> cap 150      (can only make the limit tighter)
 *   "increase my budget to ₹200"     -> change to 200 (may raise it)
 *   "remove my budget"               -> remove it
 *   "suggest something else", "anything is fine", "something cheaper", "yes"
 *                                    -> nothing: the saved cap stays
 */
export type BudgetWords = { kind: "cap" | "change"; amount: number } | { kind: "remove" } | null;

/** "₹1,500" -> "1500", so amounts are easy to match. */
const clean = (text: string) =>
  text.toLowerCase().replace(/[’']/g, "").replace(/(\d),(?=\d)/g, "$1").replace(/₹|\brs\.?(?=\s*\d)|\binr\b/g, " ").replace(/\s+/g, " ").trim();

const NEGATED = /\b(dont|do not|never|not|cant|cannot|mat|without changing)\b/;
const HYPOTHETICAL = /\b(what if|should i|would it)\b/;
const PER_DISH = /\b(each|apiece|per (dish|item|plate|piece|person|head))\b/;
// A number that is money: not "30 minutes", "2 plates" or "50%".
const MONEY = String.raw`(\d{2,6})(?!\d)(?!\s*(?:%|(?:min|mins|minutes?|hours?|hrs?|km|kms|stars?|am|pm|people|persons?|plates?|pieces?|pcs|items?|dish|dishes)\b))`;
const LIMIT_WORD = String.raw`(?:budget|spending|limit|cap)`;

const CHANGE = [
  // "increase my budget to 200", "make the limit 200", "budget badha do 200"
  new RegExp(String.raw`\b(?:increase|raise|extend|bump|change|update|set|make|badha\w*|badhao)\b[^.!?\d]*\b${LIMIT_WORD}\b(?![^.!?\d]*\bby\b)[^.!?\d]*\b${MONEY}`),
  // "my budget is now 200", "budget 200 kar do"
  new RegExp(String.raw`\b${LIMIT_WORD}\b[^.!?\d]*\bnow\b[^.!?\d]*\b${MONEY}`),
  new RegExp(String.raw`\b${LIMIT_WORD}\b[^.!?\d]*\b${MONEY}[^.!?\d]*\b(?:kar do|kardo|karo|now)\b`),
  // "I can spend up to 200", "you can go up to 200"
  new RegExp(String.raw`\bcan (?:spend|go|stretch|pay)\b(?: up| upto)?(?: to)? ?\b${MONEY}`),
  // "actually, under 300"
  new RegExp(String.raw`\bactually\b[^.!?\d]*\b(?:under|below|within|up to|upto|max)\b[^.!?\d]*\b${MONEY}`),
];
const REMOVE = new RegExp(String.raw`\b(?:remove|forget|drop|ignore|no|hata do|hatao)\b(?: \w+){0,2} ${LIMIT_WORD}\b|\b${LIMIT_WORD}\b (?:hata do|hatao|doesnt matter)`);
const CAP = [
  new RegExp(String.raw`\b(?:under|below|within|less than|cheaper than|up to|upto|max|maximum|at most|(?:not|no) more than)\b(?: of| is)? ?\b${MONEY}`),
  new RegExp(String.raw`\b${LIMIT_WORD}\b(?: of| is| hai|:)* ?\b${MONEY}`),
  new RegExp(String.raw`\b(?:only|just) (?:have|got|spend) ?\b${MONEY}|\bhave only ?\b${MONEY}`),
  new RegExp(String.raw`\b${MONEY}\s*(?:rupees|rupaye|rupay|rs)?\s*(?:ke andar|ke neeche|se kam|se neeche|tak|max|or less|or under)\b`),
];

const firstAmount = (patterns: RegExp[], t: string): number | null => {
  for (const p of patterns) {
    const m = t.match(p);
    const n = m?.slice(1).find(Boolean);
    if (n && Number(n) >= 20) return Number(n);
  }
  return null;
};

export function budgetFromText(text: string): BudgetWords {
  const t = clean(text);
  if (!t || HYPOTHETICAL.test(t) || PER_DISH.test(t)) return null;
  if (!NEGATED.test(t)) {
    const change = firstAmount(CHANGE, t);
    if (change != null) return { kind: "change", amount: change };
    if (REMOVE.test(t)) return { kind: "remove" };
  }
  const cap = firstAmount(CAP, t);
  return cap == null || /\b(?:dont|do not|never)\b/.test(t) ? null : { kind: "cap", amount: cap };
}

/** Do the user's words clearly ask for THIS higher cap (or, with null, for no cap)? */
export function asksToRaiseBudget(userRequest: string | undefined, next: number | null): boolean {
  const said = budgetFromText(userRequest ?? "");
  return next === null ? said?.kind === "remove" : said?.kind === "change" && said.amount === next;
}

/** Same idea for the delivery-time limit: "45 minutes is fine", "remove the time limit". */
export function asksToRelaxEta(userRequest: string | undefined, next: number | null): boolean {
  const t = clean(userRequest ?? "");
  if (!t || NEGATED.test(t) || HYPOTHETICAL.test(t)) return false;
  if (next === null) return /\b(remove|forget|drop|ignore|no)\b(?: \w+){0,2} (time|delivery|eta)( time)? limit\b|\bno (rush|hurry)\b|\btake your time\b/.test(t);
  return new RegExp(String.raw`\b${next} ?(?:min|mins|minutes?)\b`).test(t);
}

/** "start over", "new order": the user drops the old request, its limits included. "Clear the cart" alone does not. */
export function asksToStartOver(userRequest: string | undefined): boolean {
  const t = clean(userRequest ?? "");
  return !NEGATED.test(t) && /\b(start (over|again|afresh|fresh)|(new|fresh) order|naya order|phir se shuru)\b/.test(t);
}
