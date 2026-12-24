/**
 * Diet and allergen rules. Pure functions, no database, so they are easy to
 * unit-test. Every place that touches food (search, menu, cart, preview,
 * place order) calls checkDishForUser(), so the rule lives in one spot.
 */
import type { Diet, VegType } from "@/db/schema";
import { OPENERS, clausesOf, isClearRequest, plain, withoutQuestions, type Clause } from "./intent";

export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;

/** Words people (or other apps) use, mapped to the dataset's allergen names. */
const ALLERGEN_ALIASES: Record<string, Allergen[]> = {
  dairy: ["dairy"],
  milk: ["dairy"],
  lactose: ["dairy"],
  cheese: ["dairy"],
  paneer: ["dairy"],
  gluten: ["gluten"],
  wheat: ["gluten"],
  soy: ["soy"],
  soya: ["soy"],
  soybean: ["soy"],
  peanut: ["peanut"],
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  tree_nut: ["tree_nut"],
  tree_nuts: ["tree_nut"],
  treenut: ["tree_nut"],
  treenuts: ["tree_nut"],
  cashew: ["tree_nut"],
  cashews: ["tree_nut"],
  almond: ["tree_nut"],
  almonds: ["tree_nut"],
  // "Nuts" is ambiguous, so we block both kinds. Safer, and no extra question.
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],
  egg: ["egg"],
  eggs: ["egg"],
  shellfish: ["shellfish"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  shrimp: ["shellfish"],
  crab: ["shellfish"],
  lobster: ["shellfish"],
};

export type NormalizedAllergens = { allergens: Allergen[]; unknown: string[] };

/** "Peanuts", "tree nuts", "milk" -> ["peanut", "tree_nut", "dairy"]. Unknown words are returned separately. */
export function normalizeAllergens(input: readonly string[]): NormalizedAllergens {
  const out = new Set<Allergen>();
  const unknown: string[] = [];
  for (const raw of input) {
    const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (!key) continue;
    const mapped = ALLERGEN_ALIASES[key];
    if (mapped) mapped.forEach((a) => out.add(a));
    else unknown.push(raw);
  }
  return { allergens: ALLERGENS.filter((a) => out.has(a)), unknown };
}

/** Which dish types each diet allows. Jain additionally needs jain_friendly = true. */
export function dietAllows(diet: Diet, dish: { vegType: VegType; jainFriendly: boolean }): boolean {
  switch (diet) {
    case "veg":
      return dish.vegType === "veg";
    case "jain":
      return dish.vegType === "veg" && dish.jainFriendly;
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "nonveg":
      return true;
  }
}

export type DishFacts = { vegType: VegType; jainFriendly: boolean; allergens: readonly string[] };

export type Restrictions = { diet: Diet; allergens: readonly string[] };

export type DishCheck =
  | { ok: true }
  | { ok: false; code: "ALLERGEN_CONFLICT"; conflictingAllergens: string[] }
  | { ok: false; code: "DIET_CONFLICT"; diet: Diet; dishType: VegType };

/**
 * The single safety check for food. Allergens are checked first because they
 * are the more serious problem (an egg allergy blocks egg dishes even for a
 * non-vegetarian user).
 */
export function checkDishForUser(dish: DishFacts, r: Restrictions): DishCheck {
  const blocked = new Set(r.allergens);
  const conflicts = dish.allergens.filter((a) => blocked.has(a));
  if (conflicts.length > 0) return { ok: false, code: "ALLERGEN_CONFLICT", conflictingAllergens: conflicts };
  if (!dietAllows(r.diet, dish)) return { ok: false, code: "DIET_CONFLICT", diet: r.diet, dishType: dish.vegType };
  return { ok: true };
}

/**
 * Restrictions can only get stricter during a conversation: the profile's
 * allergens plus any extra ones for this cart. Nothing here can remove one.
 */
export function mergeAllergens(profile: readonly string[], extra: readonly string[]): Allergen[] {
  const all = new Set([...profile, ...extra]);
  return ALLERGENS.filter((a) => all.has(a));
}

/** Allowed dish sets are nested, from Jain through unrestricted. */
export function stricterDiet(a: Diet, b?: Diet | null): Diet {
  const order: Diet[] = ["jain", "veg", "eggetarian", "nonveg"];
  return b && order.indexOf(b) < order.indexOf(a) ? b : a;
}

const DIET = "(jain|veg|eggetarian)";
const SHELLFISH = "prawns?|shrimps?|crab";
const MEAT = `nonveg|meat|chicken|mutton|lamb|keema|fish|${SHELLFISH}|rogan josh`;
const EGG = "eggs?|omelettes?";
const has = (words: string, text: string) => new RegExp(String.raw`\b(?:${words})\b`).test(text);
const FOOD = `(?:jain|veg|eggetarian|${MEAT}|${EGG})`;
const LIST_END = String.raw`(?=\W*$|[,.!?;]| (?:or|and|please|pls|today|under|for)\b)`;
const LISTED = "(?:,| or| and|, or|, and)";
// "No chicken, mutton or fish" and "no onion, garlic or egg" reject everything on the list. "Without egg, chicken biryani" still wants the biryani.
const REJECTED = new RegExp(
  String.raw`\b(?:(?:not|except|isnt|allergic to|instead of|other than|(?:any|every)thing but|remove|cancel|skip|replace|swap|change|take out|get rid of|(?:cant|cannot) (?:want|like|need|eat|add|have))(?: (?:a|an|the|my|any|only|to be))* ${FOOD}\b|` +
    String.raw`(?:no|without|avoid|(?:dont|do not|never) (?:want|like|need|eat|add|have|include|put|use|give me|order|get))(?: (?:a|an|the|my|any|only|to be))* (?:${FOOD}\b|(?:\w+${LISTED} )+${FOOD}\b${LIST_END}))` +
    String.raw`(?:${LISTED} ${FOOD}${LIST_END})*`, "g");
/** One spelling for each diet, without what the user rejected: "no chicken, only vegetarian" becomes ", only veg". */
const dietWords = (text: string) =>
  plain(text).replace(/\bnon[ ,-]*veg(?:etarian)?\b/g, "nonveg").replace(/\bveg(?:etarians?|gie)?\b/g, "veg").replace(REJECTED, "");

/** Meat or egg named in `words`. Eggs the user is allergic to are not a wish for eggs. */
function animalFood(words: string, avoided: Allergen[]): Diet | undefined {
  const t = words
    .replace(new RegExp(String.raw`\b(?:${EGG})\b`, "g"), (word) => (avoided.includes("egg") ? "" : word))
    .replace(new RegExp(String.raw`\b(?:${SHELLFISH})\b`, "g"), (word) => (avoided.includes("shellfish") ? "" : word));
  return has(MEAT, t) ? "nonveg" : has(EGG, t) ? "eggetarian" : undefined;
}

/** "Add a chicken biryani", "my friend wants fish", "non-veg is fine". */
const ASKS_FOR_DISH = new RegExp(
  `^${OPENERS}(?:(?:can|could|will|would|may) (?:you|i|we) |you can |lets |let me )?(?:please |also |just )*` +
    "(?:add|order|get|give|bring|send|show|find|suggest|recommend|include|put|make|change|switch|swap|replace|try|have|search)\\b|" +
    "\\b(?:wants?|needs?|craving|prefer|(?:would|id|ill|well|lets) (?:like|love|have|take|get|try|go))\\b(?! to (?:know|check|ask))|\\b(?:fine|ok|okay|allowed)\\b",
);
/** Asks for facts, even when it begins like an order: "show me the ingredients of the chicken biryani". */
const ASKS_FOR_FACTS = /\b(?:ingredients?|contain\w*|calories|recipe|made (?:of|with)|tell|explain|describe|know|why|how|which|whats?|whether)\b/;
/** Talks about a dish instead of ordering it: "this has chicken", "my friend ate fish yesterday". */
const TALKS_ABOUT = new RegExp(`^${OPENERS}(?:my|our|his|her)\\b|\\b(?:i|im|ive|we|you|he|she|its?|this|that|thats|these|those|they|theres?|is|are|was|has|had|have|does|did|ate|yesterday|last|hai|isme)\\b`);

/** A clear request for food, or just the name of a dish: "2 butter chicken". A dish that is only mentioned doesn't count. */
const asksForDish = (c: Clause) =>
  isClearRequest(c) && !ASKS_FOR_FACTS.test(c.text) && (ASKS_FOR_DISH.test(c.text.replace(new RegExp(`^${OPENERS}`), "")) || !TALKS_ABOUT.test(c.text));

/** The parts of a message that clearly ask for food. "…and eggs" counts only if the part before it does. */
function dishRequests(text: string): string {
  let asks = false;
  return clausesOf(dietWords(text)).filter((c) => (asks = asksForDish(c) && (!c.continues || asks))).map((c) => c.text).join(", ");
}

/** "Remove the veg restriction" takes back "only veg today". "Remove the veg biryani" doesn't. */
const DROPS_DIET = /\b(?:remove|forget|drop|ignore|cancel|lift)(?: about)?(?: (?:the|my|our|this|that|only))* (?:veg(?:etarian)?|jain|eggetarian|diet(?:ary)?)(?: only| diet)? (?:restriction|limit|rule)s?\b/;
const dropsDiet = (text: string) => clausesOf(plain(text)).some((c) => isClearRequest(c) && DROPS_DIET.test(c.text));

/**
 * What the user clearly asks for needs at least this diet: "a chicken biryani" needs nonveg, "egg
 * fried rice" eggetarian. This relaxes "only veg today", so "does this contain chicken?" is not enough.
 */
export const dietNeeded = (text: string): Diet | undefined => (dropsDiet(text) ? "nonveg" : animalFood(dishRequests(text), avoidedAllergens(text)));

/** Do the user's words clearly ask for a diet this loose? "Add a chicken dish too" does, "suggest something else" doesn't. */
export function asksForDiet(userRequest: string | undefined, next: Diet): boolean {
  const named = dietNeeded(userRequest ?? "") ?? dietNamed(dishRequests(userRequest ?? ""));
  return named != null && stricterDiet(next, named) === next;
}

const dietNamed = (words: string) => (["jain", "veg", "eggetarian"] as const).find((d) => has(d, words));

/** The diet named in a search: "veg biryani" is veg. "Veg or chicken biryani" and "non-veg biryani" are not limited. */
export function requestedDiet(text: string): Diet | undefined {
  const t = withoutQuestions(dietWords(text));
  return animalFood(t, avoidedAllergens(text)) ? undefined : dietNamed(t);
}

const ORDER_DIET = [
  String.raw`\b${DIET} (?:food|meals?|lunch|dinner|breakfast|snacks?|khana|party|order)\b`,
  // "Only veg today", but not "only a veg burger": after the diet the sentence ends or talks about something else.
  String.raw`\b(?:only|strictly|pure|sirf|all|everything|im|i am|i eat|were|we are|we eat)(?: (?:should|must|be|is|a|only|all|strictly|pure))* ${DIET}(?=\W*$|[.,!?;]| (?:today|tonight|please|pls|for|this|and|but|because|since|with|without|under|below|within|in)\b)`,
  String.raw`\b${DIET} only\b`,
].map((pattern) => new RegExp(pattern));

/**
 * A diet for the WHOLE order: "only veg today", "we are vegetarian", "Jain food please".
 * "A veg pizza" names one dish, so it says nothing about the rest of the order.
 */
export function orderDietFromText(text: string): Diet | undefined {
  if (!requestedDiet(text)) return undefined;
  const t = withoutQuestions(dietWords(text));
  for (const pattern of ORDER_DIET) {
    const said = t.match(pattern)?.[1];
    if (said) return said as Diet;
  }
}

// Clear names of an allergen. "No paneer" is often about one dish, so it doesn't hide everything with dairy.
const ALLERGEN_NAME = /^(?:dairy|milk|lactose|gluten|wheat|soya?|peanuts?|groundnuts?|tree_nuts?|nuts?|eggs?|shellfish)$/;
// What can follow it: "no peanuts please", "without dairy under 350". In "no egg curry" the word is part of a dish.
const AFTER_ALLERGEN = /^(?:please|pls|today|at|ok|okay|thanks|either|in|on|to|into|anywhere|anymore|under|below|within|max|for|with|budget|if|because|since|but|so|then|no|not|dont|do|without|avoid|i|im|my|show|give|get|order|add|only|just)$/;
const DENIED = /\b(?:not|dont|do not|never|without|nobody|no longer|no one)\b[^,]*$|\bno $/; // "I'm not allergic to", "no nut allergy"
const AVOIDS = [
  "allerg(?:ic|y|ies)(?: to| is| are|:)|(?:cant|cannot) (?:eat|have)",
  // "Don't avoid peanuts" and "no need to avoid" allow them.
  String.raw`(?<!\b(?:not|dont) )(?:no|without)|(?<!\b(?:not|dont)(?: \w+){0,2} |\bno (?:need|reason) to )(?:avoid|exclude|skip|hold|leave out)|nothing (?:with|containing)|free (?:of|from)`,
  // "Don't add peanuts", "please do not include", "I don't want", "it should not contain". Not "you don't add peanuts, right?".
  String.raw`(?:(?<!\b(?:you|they) )dont|(?<!\b(?:you|they) do )not|never|doesnt|shouldnt|mustnt) (?:add|include|put|use|want|contain|have|serve|send|order|(?:give|get)(?: me)?)`,
].join("|");
/** "any", "anything with", "a dish that has": words between "no" and the allergen. */
const BEFORE_ALLERGEN = /^(?:(?:any|the|all) )*(?:(?:anything|something|food|dish|dishes|items?|things?) (?:with|containing|that (?:has|have|contains?)) (?:any )?)?/;

/** Everything the user says to avoid in this order: "no peanuts", "don't add nuts", "allergic to peanuts and eggs", "gluten free". */
export function avoidedAllergens(text: string): Allergen[] {
  const found: string[] = [];
  const known = (word: string) => normalizeAllergens([word]).allergens.length > 0;
  for (const sentence of withoutQuestions(plain(text).replace(/\btree[ -]?(nuts?)\b/g, "tree_$1")).split(/[.!?;]+/)) {
    for (const m of sentence.matchAll(/\b(\w+)[ -]free\b/g)) if (ALLERGEN_NAME.test(m[1])) found.push(m[1]);
    for (const m of sentence.matchAll(/((?:\w+(?:, and |, | and | or ))*\w+) allerg(?:y|ies)\b/g))
      if (!DENIED.test(sentence.slice(0, m.index))) found.push(...m[1].split(/, and |, | and | or /).filter(known));
    for (const m of sentence.matchAll(new RegExp(String.raw`\b(${AVOIDS}) `, "g"))) {
      if (m[1].startsWith("allerg") && DENIED.test(sentence.slice(0, m.index))) continue;
      const strong = /^(?:allerg|can)/.test(m[1]); // then "prawns" or "paneer" counts too
      // Read the list item by item, and stop at the first other thing: "no peanuts and egg curry" wants the curry.
      for (const item of sentence.slice(m.index + m[0].length).split(/,(?: and| or)?|&|\b(?:and|or|aur)\b/)) {
        if (!item.trim()) continue; // "nuts and/or eggs", "nuts (peanuts), eggs"
        const [word, next] = item.trim().replace(BEFORE_ALLERGEN, "").split(/\s+/);
        const clear = !next || AFTER_ALLERGEN.test(next);
        if (strong ? !known(word) : !ALLERGEN_NAME.test(word) || !clear) break;
        found.push(word);
        if (next) break;
      }
    }
  }
  return normalizeAllergens(found).allergens;
}
