/**
 * Diet and allergen rules. Pure functions, no database, so they are easy to
 * unit-test. Every place that touches food (search, menu, cart, preview,
 * place order) calls checkDishForUser(), so the rule lives in one spot.
 */
import type { Diet, VegType } from "@/db/schema";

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
// "No chicken, mutton or fish" rejects all three. "Without egg, chicken biryani" still wants the biryani.
const REJECTED = new RegExp(
  String.raw`\b(?:no|not|without|avoid|except|isnt|(?:dont|do not|cant|cannot) (?:want|like|need|eat|add|have))(?: (?:a|an|any|only|to be))* ${FOOD}\b` +
    String.raw`(?:(?:,| or| and|, or|, and) ${FOOD}(?=\W*$|[,.!?;]| (?:or|and|please|pls|today|under|for)\b))*`, "g");
/** One spelling for each diet, without what the user rejected: "no chicken, only vegetarian" becomes ", only veg". */
const dietWords = (text: string) =>
  text.toLowerCase().replace(/[’']/g, "").replace(/\bnon[ -]*veg(?:etarian)?\b/g, "nonveg").replace(/\bveg(?:etarians?|gie)?\b/g, "veg").replace(REJECTED, "");
/** "Is this Jain?", "Is there chicken in it?": a question about a dish, not a wish. */
const ASKS_ABOUT_DISH = /^\W*(?:(?:so|and|but|ok|okay) )*(?:is|are|was|does|did|has|which|why|how|will)\b/;

/** Meat or egg the message really asks for. "Allergic to eggs" and "no prawns" don't. */
function animalFood(text: string): Diet | undefined {
  const avoided = avoidedAllergens(text);
  const t = dietWords(text)
    .replace(new RegExp(String.raw`\b(?:${EGG})\b`, "g"), (word) => (avoided.includes("egg") ? "" : word))
    .replace(new RegExp(String.raw`\b(?:${SHELLFISH})\b`, "g"), (word) => (avoided.includes("shellfish") ? "" : word));
  return has(MEAT, t) ? "nonveg" : has(EGG, t) ? "eggetarian" : undefined;
}

/** What the user's own request needs at least: "a chicken biryani" needs nonveg, "egg fried rice" eggetarian. */
export function dietNeeded(text: string): Diet | undefined {
  return ASKS_ABOUT_DISH.test(dietWords(text)) ? undefined : animalFood(text);
}

/** The diet named in a search: "veg biryani" is veg. "Veg or chicken biryani" and "non-veg biryani" are not limited. */
export function requestedDiet(text: string): Diet | undefined {
  const t = dietWords(text);
  if (animalFood(text)) return undefined;
  return (["jain", "veg", "eggetarian"] as const).find((d) => has(d, t));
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
  const t = dietWords(text);
  if (!requestedDiet(text) || ASKS_ABOUT_DISH.test(t)) return undefined;
  for (const pattern of ORDER_DIET) {
    const said = t.match(pattern)?.[1];
    if (said) return said as Diet;
  }
}

// Clear names of an allergen. "No paneer" is often about one dish, so it doesn't hide everything with dairy.
const ALLERGEN_NAME = /^(?:dairy|milk|lactose|gluten|wheat|soya?|peanuts?|groundnuts?|tree_nuts?|nuts?|eggs?|shellfish)$/;
// What can follow it: "no peanuts please", "without dairy under 350". In "no egg curry" the word is part of a dish.
const AFTER_ALLERGEN = /^(?:please|pls|today|at|ok|okay|thanks|either|in|under|below|within|max|for|with|budget|if|because|since|but|so|i|im|my|show|give|get|order|add|only|just)$/;
const DENIED = /\b(?:not|dont|do not|never|without|nobody|no longer|no one)\b[^,]*$|\bno $/; // "I'm not allergic to", "no nut allergy"

/** Everything the user says to avoid in this order: "no peanuts", "allergic to peanuts and eggs", "a nut allergy", "gluten free". */
export function avoidedAllergens(text: string): Allergen[] {
  const found: string[] = [];
  const known = (word: string) => normalizeAllergens([word]).allergens.length > 0;
  const plain = text.toLowerCase().replace(/[’']/g, "").replace(/\btree[ -]?(nuts?)\b/g, "tree_$1");
  for (const sentence of plain.split(/[.!?;\n]+/)) {
    if (ASKS_ABOUT_DISH.test(sentence)) continue;
    for (const m of sentence.matchAll(/\b(\w+)[ -]free\b/g)) if (ALLERGEN_NAME.test(m[1])) found.push(m[1]);
    for (const m of sentence.matchAll(/((?:\w+(?:, and |, | and | or ))*\w+) allerg(?:y|ies)\b/g))
      if (!DENIED.test(sentence.slice(0, m.index))) found.push(...m[1].split(/, and |, | and | or /).filter(known));
    for (const m of sentence.matchAll(/\b(allerg(?:ic|y|ies)(?: to| is| are|:)|(?:cant|cannot) (?:eat|have)|(?<!\b(?:not|dont|to) )(?:no|without|avoid)) /g)) {
      if (m[1].startsWith("allerg") && DENIED.test(sentence.slice(0, m.index))) continue;
      const strong = /^(?:allerg|can)/.test(m[1]); // then "prawns" or "paneer" counts too
      // Read the list item by item, and stop at the first other thing: "no peanuts and egg curry" wants the curry.
      for (const item of sentence.slice(m.index + m[0].length).split(/,(?: and| or)?|&|\b(?:and|or|aur)\b/)) {
        const [word, next] = item.trim().replace(/^(?:any|the|all) /, "").split(/\s+/);
        const clear = !next || AFTER_ALLERGEN.test(next);
        if (strong ? !known(word) : !ALLERGEN_NAME.test(word) || !clear) break;
        found.push(word);
        if (next) break;
      }
    }
  }
  return normalizeAllergens(found).allergens;
}
