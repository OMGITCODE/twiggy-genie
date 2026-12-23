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

/** Read the diet before tokenization removes words such as “veg”. */
export function requestedDiet(text: string): Diet | undefined {
  const words = text.toLowerCase().replace(/\bnon[\s-]*(?:veg|vegetarian)\b/g, "")
    .replace(/\b(?:not|no|isnt|isn't) (?:jain|veg|vegetarian|eggetarian)\b/g, "");
  if (/\bjain\b/.test(words)) return "jain";
  if (/\b(?:veg|vegetarian)\b/.test(words)) return "veg";
  if (/\beggetarian\b/.test(words)) return "eggetarian";
}
