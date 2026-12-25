/**
 * Diet and allergen rules. Pure functions, no database, so they are easy to
 * unit-test. Every place that touches food (search, menu, cart, preview,
 * place order) calls checkDishForUser(), so the rule lives in one spot.
 */
import type { Diet, VegType } from "@/db/schema";
import { OPENERS, beginsNewThought, clausesOf, isClearRequest, plain, questionsOf, withoutQuestions, type Clause } from "./intent";
import { budgetFromText, etaCapFromText, itemCapFromText } from "./limits";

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
  // Hinglish names
  mungfali: ["peanut"],
  moongfali: ["peanut"],
  mungphali: ["peanut"],
  moongphali: ["peanut"],
  kaju: ["tree_nut"],
  badam: ["tree_nut"],
  doodh: ["dairy"],
  anda: ["egg"],
  ande: ["egg"],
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
const MEAT_NO = new RegExp(String.raw`\b(?:${MEAT}) no(?=\W*$|[,.!?;])`, "g"); // "eggs yes, meat no"
/** One spelling for each diet. */
const dietSpelling = (text: string) => plain(text).replace(/\bnon[ ,-]*veg(?:etarian)?\b/g, "nonveg").replace(/\bveg(?:etarians?|gie)?\b/g, "veg");
/** The same without what the user rejected: "no chicken, only vegetarian" becomes ", only veg". */
const dietWords = (text: string) => dietSpelling(text).replace(REJECTED, "").replace(MEAT_NO, "");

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
const TALKS_ABOUT = new RegExp(`^${OPENERS}(?:my|our|his|her)\\b|\\b(?:i|im|ive|we|weve|you|he|she|its?|this|that|thats|these|those|they|theres?|is|are|was|has|had|have|does|did|ate|yesterday|last|hai|isme)\\b`);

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
  const words = dietWords(text);
  const t = withoutQuestions(words);
  return animalFood(t, avoidedAllergens(text)) ? undefined : (dietNamed(t) ?? firstMatch(MY_DIET, questionsOf(words)));
}

// "Only veg today", but not "only a veg burger": after the diet the sentence ends or talks about something else.
const DIET_ENDS = String.raw`(?=\W*$|[.,!?;]| (?:today|tonight|please|pls|for|this|and|but|because|since|with|without|under|below|within|in)\b)`;
const SMALL_WORDS = "(?: (?:should|must|be|is|an?|only|all|strictly|pure))*";

/** The user's own diet. It also counts inside a question: "is this ok given that I'm vegetarian?", "…given my Jain diet?" Not "who said I'm vegetarian?" */
const MY_DIET = [
  String.raw`(?<!\b(?:think|says?|said|assume)(?: that)? )\b(?:im|i am|were|we are|as an?|being)${SMALL_WORDS} ${DIET}(?:${DIET_ENDS}| (?:person|family)\b)`,
  String.raw`(?<!\b(?:do|did|can|could|should) )\b(?:i|we)(?: \w+)? eat${SMALL_WORDS} ${DIET}(?:${DIET_ENDS}| (?:food|meals?|dishes)\b)`,
  String.raw`\b(?:my|our|(?:im|i am|we are) on|(?:i|we)(?: \w+)? (?:follow|have|keep))(?: (?:an?|the|strict|pure|strictly|only))* ${DIET} diet\b`,
  String.raw`\b(?:my|our) diet is${SMALL_WORDS} ${DIET}\b`,
].map((pattern) => new RegExp(pattern));

const ORDER_DIET = [
  new RegExp(String.raw`\b${DIET} (?:food|meals?|lunch|dinner|breakfast|snacks?|khana|party|order)\b`),
  new RegExp(String.raw`\b(?:only|strictly|pure|sirf|all|everything)${SMALL_WORDS} ${DIET}${DIET_ENDS}`),
  new RegExp(String.raw`\b${DIET} only\b`),
  ...MY_DIET,
];

/** The diet that the first fitting pattern finds in one of the texts. */
const firstMatch = (patterns: RegExp[], texts: string[]) =>
  patterns.flatMap((pattern) => texts.map((t) => t.match(pattern)?.[1])).find(Boolean) as Diet | undefined;

/** A diet that the user names for the whole order. */
export function namedDiet(text: string): Diet | undefined {
  if (!requestedDiet(text)) return undefined;
  const words = dietWords(text);
  return firstMatch(ORDER_DIET, [withoutQuestions(words)]) ?? firstMatch(MY_DIET, questionsOf(words));
}

/**
 * A diet for the WHOLE order: "only veg today", "we are vegetarian", "Jain food please", "I don't eat meat".
 * "A veg pizza" names one dish, so it says nothing about the rest of the order.
 */
export function orderDietFromText(text: string): Diet | undefined {
  const named = namedDiet(text);
  if (named || !saysNoMeat(text) || wants("nonveg", text)) return named; // "I don't eat meat, but my friend wants chicken"
  return eatsEggs(text) ? "eggetarian" : "veg";
}

// ---- "I don't eat meat": no meat for sure, but it doesn't say whether eggs are fine ----

const START = `(?:^|[,.!?;] )${OPENERS}`;
/** "Meat", "fish or meat", "non-veg food". */
const ANY_MEAT = `(?:(?:${MEAT}|${EGG}|seafood|beef|pork)${LISTED} )*(?:any )?(?:meat|nonveg)(?: (?:food|items?|dishes|products?))?`;
/** Not "I don't eat meat on Tuesdays", "…that often" or "…unless it's halal". */
const ALWAYS = String.raw`(?! (?:on|every\w*|at (?!all\b)|during|often|much|daily|usually|unless|when|before|after|until|till|from|with|which|that|a lot|if (?:its|it is|it isnt))\b)`;
/** The user, about themselves. Not "why do you think I…" or "usually I…". The "I" can be missing at the start: "dont eat meat". */
const I_DO =
  String.raw`(?:(?<!\b(?:why|says?|said|think|thought|assumed?|not that|usually|normally|generally|sometimes|mostly|on \w+days?|at home),? )\b(?:i|we|ive|weve) |${START})` +
  "(?:(?:really|just|actually|personally|also|still|have) )*";
/** The user's own diet, so it counts inside a question too: "what do you suggest if I don't eat meat?" */
const I_EAT_NO_MEAT = [
  String.raw`${I_DO}(?:dont|do not|never|cant|cannot|no longer) (?:(?:really|actually|ever|even) )?eat (?:any )?${ANY_MEAT}\b${ALWAYS}`,
  String.raw`${I_DO}(?:avoid|stopped eating|quit eating|gave up|given up) ${ANY_MEAT}\b${ALWAYS}`,
  String.raw`${I_DO}(?:dont|do not) (?:want|like|need|have|take) (?:any )?${ANY_MEAT}${DIET_ENDS}`, // not "I don't want meat pizza"
  String.raw`\b(?:im|i am|we are) not (?:an? )?(?:big )?(?:meat|nonveg)[ -]?eaters?\b`,
].map((pattern) => new RegExp(pattern));
/** "No meat please", "something without meat", "anything but meat", "non-veg nahi khata". */
const NO_MEAT = [
  `${START}no (?:more )?${ANY_MEAT}${DIET_ENDS}`,
  String.raw`\b(?:food|meals?|lunch|dinner|breakfast|snacks?|dishes|\w+thing) (?:without|with no|but|except) ${ANY_MEAT}(?:${DIET_ENDS}| (?:is|works)\b)`,
  String.raw`${START}(?:(?:main|mai|hum|ham)(?: log)? )?(?:meat|nonveg) (?:nahi|nahin|nhi) (?:kha+t[aei]|chahiye)\b`,
].map((pattern) => new RegExp(pattern));

function saysNoMeat(text: string): boolean {
  const said = dietSpelling(text);
  return [...I_EAT_NO_MEAT, ...NO_MEAT].some((p) => p.test(withoutQuestions(said))) || questionsOf(said).some((question) => I_EAT_NO_MEAT.some((p) => p.test(question)));
}

const I_EAT = String.raw`\b(?:i|we)(?: (?:do|can|only|still|also|just))* (?:eat|take)(?: only)? `;
/** A clear request for a dish that needs this diet, "eggs are fine", or "I eat eggs". */
const wants = (diet: "eggetarian" | "nonveg", text: string) =>
  dietNeeded(text) === diet || clausesOf(dietWords(text)).some((c) => isClearRequest(c) && new RegExp(`${I_EAT}(?:${diet === "nonveg" ? MEAT : EGG})\\b`).test(c.text));

const EXCEPT_EGGS = new RegExp(String.raw`\b(?:meat|nonveg)(?: food)?,? (?:except|other than|apart from)(?: for)? (?:${EGG})\b`);
/** Did the user clearly say that eggs are fine? */
export const eatsEggs = (text: string): boolean =>
  !avoidedAllergens(text).includes("egg") && !/\b(?:neither|nor)\b/i.test(text) && (wants("eggetarian", text) || EXCEPT_EGGS.test(dietSpelling(text)));

/**
 * Meat is out, but we can't tell whether eggs are fine. They stay out too until the user says so, because
 * a dish can have egg without its name saying it, like a brownie. Genie asks when it matters (genie/eggs.ts).
 */
export const leavesEggsOpen = (text: string): boolean => !namedDiet(text) && orderDietFromText(text) === "veg" && !avoidedAllergens(text).includes("egg");

const VEGAN = /\b(?:vegans?|plant[ -]based)\b/gi;
/** Names vegan food in any way: "I'm vegan", "is this vegan?". Not "I'm not vegan". */
export const namesVegan = (text: string): boolean => clausesOf(plain(text)).some((c) => c.text.search(VEGAN) >= 0 && !/\b(?:non|not|isnt|arent|dont|doesnt|never)\b/.test(c.text));
/** Vegan for the WHOLE order, read with the same rules as "vegetarian": "I'm vegan", "only vegan today", "vegan food please". Not "a vegan pizza". */
export const wantsVeganOrder = (text: string): boolean => namesVegan(text) && namedDiet(text.replace(VEGAN, "vegetarian")) === "veg";

/** "Egg Biryani" says it, "Chocolate Brownie" doesn't. */
export const isNamedAfterEggs = (dish: string): boolean => has(EGG, dish.toLowerCase());

// Clear names of an allergen. "No paneer" is often about one dish, so it doesn't hide everything with dairy.
const ALLERGEN_NAME = /^(?:dairy|milk|lactose|gluten|wheat|soya?|peanuts?|groundnuts?|tree_nuts?|nuts?|cashews?|almonds?|eggs?|shellfish|m(?:u|oo)ng(?:f|ph)ali|kaju|badam|doodh|and[ae])$/;

/**
 * A food named after its allergen, like "peanut butter" or "soy sauce". It is kept together as one word, like "tree_nut",
 * so "I have a soy sauce allergy" doesn't look like an allergy to "sauce". Its first part says which allergen it is.
 */
const FOOD_PART = "(?:butter|sauce|milk|oil|proteins?|flour|beans?|whites?|yolks?|powder|products?)";
const NAMED_FOOD = new RegExp(String.raw`\b(${Object.keys(ALLERGEN_ALIASES).join("|")})[ -]?(${FOOD_PART})\b`, "g");
const JOINED = new RegExp(`_(?=${FOOD_PART}\\b)`, "g");
/** Only an allergy counts for such a food. After "no" or "free" it stays two words: "no peanut butter toast" is about one dish. */
const apart = (text: string) => text.replace(JOINED, " ");
const allergenIn = (word: string) => apart(word).split(" ")[0];
const isKnown = (word: string) => normalizeAllergens([allergenIn(word)]).allergens.length > 0;

/** Other ways to write the same thing, so the rules below need to know only one. */
const spelling = (text: string) =>
  plain(text)
    .replace(/\btree[ -]?(nuts?)\b/g, "tree_$1")
    .replace(/\bground (nuts?)\b/g, "ground$1")
    .replace(NAMED_FOOD, "$1_$2")
    .replace(/\beggless\b/g, "egg free")
    .replace(/\bnon[ -]?dairy\b/g, "no dairy")
    .replace(/\bco?eliac\b/g, "gluten intolerant")
    .replace(/\ballergic 2 /g, "allergic to ")
    .replace(/:(?=\w)/g, ": ")
    .replace(/(allerg[^.!?;]*)[.!;]+ (?=(?:and|also|plus)\b)/g, "$1, "); // "I'm allergic to nuts. Also eggs."

// ---- A list that stands AFTER its word: "no nuts or eggs", "allergic to both nuts and eggs" ----

const LIST_JOINT = /,|\b(?:and|n|or|nor|aur|ya|plus|as well as|but also)\b/;
/** Small words before an allergen. They don't change what is meant: "both nuts", "also to eggs", "traces of nuts", "a dish that has nuts". */
const BEFORE_ALLERGEN = new RegExp(
  "^(?:(?:both|either|also|even|to|an?|any|all|the|most|other|raw|cows|(?:my|our|his|her) \\w+ to|reactions? to|(?:kind|type|sort|trace)s? of|" +
    "(?:anything|something|(?:food|thing|item|dish|dishe|one)s?) (?:with|like|containing|that (?:has|have|contains?))) )+",
);
/** The plural is always the food itself: "no peanuts…". "Egg" can also begin the name of a dish: "no egg curry". */
const NEVER_A_DISH = /^(?:dairy|gluten|lactose|shellfish|\w+s)$/;
/** So after "egg" only a small word shows that the egg itself is meant: "no egg please", "no egg at all", "no egg due to allergy". */
const AFTER_ALLERGEN = new RegExp(
  "^(?:please|pls|thanks|ok|okay|today|tonight|at|whatsoever|period|ever|even|either|too|also|anywhere|anymore|is|in|on|to|into|of|for|with|under|below|within|max|budget|" +
    "if|as|due|because|since|but|so|then|no|not|dont|do|without|avoid|i|im|my|its|show|give|get|order|add|only|just|products?|items?|dishes|oil)$",
);
/** These words after an allergen don't end the list: "no nuts at all, or eggs". */
const EMPHASIS = /^(?:whatsoever|at all|ever|either|too|even traces?|of any (?:kind|type|sort))$/;
/** The end of the list says yes to something: "allergic to nuts, eggs are fine". With "or" it is still a no: "no onion, egg or milk ok?" */
const LIKED = /(?:, (?:(?!,| or ).)*?|\band (?:(?!,| or ).)*?\b(?:is|are) )(?<!\b(?:not|isnt|arent) )\b(?:fine|ok|okay|good|allowed|only)\b.*$/;
/** Begins something else: "no onions, extra cheese", "no onions, 2 eggs", "no thanks, eggs please". */
const ENDS_LIST = /^(?:\d|(?:no|not|neither|with|just|extra|more|some|it|this|that|them|too|much|thanks?|problems?|issues?|worries|rush|hurry|allerg\w*|restrictions?|preferences?|limits?|changes?)\b)/;

/** `strong` words like "allergic to" also count for prawns and paneer, whatever follows them. */
function listAfter(words: string, strong: boolean): string[] {
  const found: string[] = [];
  const items = words.split(/\bbut\b(?! also)/)[0].replace(LIKED, "").split(LIST_JOINT);
  for (const [i, item] of items.map((it) => it.trim().replace(BEFORE_ALLERGEN, "")).filter(Boolean).entries()) {
    const [word, ...rest] = item.split(/\s+/);
    const theFoodItself = !rest.length || AFTER_ALLERGEN.test(rest[0]) || (i === 0 && (strong || NEVER_A_DISH.test(word)));
    if ((strong ? isKnown(word) : ALLERGEN_NAME.test(word)) && theFoodItself) {
      found.push(word);
      if (rest.length && !EMPHASIS.test(rest.join(" "))) break;
    } else if (rest.length > 1 || ENDS_LIST.test(item) || beginsNewThought(item)) {
      break; // "no onion, garlic or eggs" goes on after the onion. "No nuts, get me eggs" ends after the nuts.
    }
  }
  return found;
}

// ---- A list that stands BEFORE its word: "nut and gluten free", "a nut and an egg allergy" ----

const LISTED_WORD = String.raw`(?:(?:an?|the) )?\w+-?`;
const LIST = String.raw`\b((?:${LISTED_WORD}(?:, and |, or |, | and | or | aur | ya ))*${LISTED_WORD})`;
/** "Nut and gluten free", "eggs and dairy are not allowed". In "curry with eggs and dairy free" the eggs are wanted. */
const FREE = new RegExp(String.raw`(?<!\b(?:with|add|extra|love|like|\d+) )${LIST} ?(?:free|(?:is|are) not (?:allowed|ok|okay|fine|good for me))\b`, "g");
/** Also "lactose intolerant" and "peanuts aur dairy se allergy hai", but not "se allergy nahi hai". */
const HAS_ALLERGY = new RegExp(String.raw`${LIST} ?(?:se |ki )?(?:allerg(?:y|ies|ic)|intoleran(?:t|ce))\b(?! nahi)`, "g");
const NO_ALLERGY = /\bno (?:(?:\w+, )*\w+,? or )?\w+ (?:allerg(?:y|ies)|intolerances?)\b/g;
/** What Hinglish says after the food: "peanuts mat dalna", "nahi chahiye", "nahi khata". Not "mat hatana" (don't remove) or "nahi dalte?" (a fact). */
const HINGLISH_DONT =
  "(?:(?:ko|bhi|bilkul|please|pls|to|toh|isme|usme) )*(?:mat|na|nahi|nahin) (?:" +
  "da?al(?:na|n[ei]|o|iye|iyega|ein|en|e|do|dena)?|(?:add|use|include|mix) kar\\w*|mila(?:na|n[ei]|o|iye|ein)|rakh(?:na|n[ei]|o|iye)|d(?:ena|o|ijiye)|chah?iye|ho(?:n[aei])?|kha(?:t[aei]|na|un?ga|ungi| sakt[aei]))";
const HINGLISH_NO = [
  new RegExp(String.raw`(?<!\b(?:with|add|extra|ek|\d+) )${LIST} ${HINGLISH_DONT}\b`, "g"),
  new RegExp(String.raw`${LIST} ke bina\b(?! (?:mat|na|nahi|nahin)\b)`, "g"), // "peanuts ke bina": without peanuts
  new RegExp(String.raw`\bbina ${LIST} ke\b`, "g"),
];
const wordsOf = (list: string) => list.split(LIST_JOINT).map((item) => item.trim().replace(/^(?:an?|the) |-$/g, ""));

// ---- The words that say "I avoid this" ----

const ALLERGIC_TO = /\b(?:allerg(?:ic|y|ies)|intoleran(?:t|ce)|sensitiv(?:e|ity))(?: to| is| are| includes?|(?<=allergic)(?! (?:and|or)\b)|(?=:)):? /g;
/** "I'm not allergic to…". A "not" in another part doesn't count: "I don't eat meat and I'm allergic to nuts". */
const isDenied = (before: string) =>
  /\b(?:(?:not|dont|never)(?! (?:only|just|sure|certain|forget|ignore)\b)|isnt|arent|wasnt|doesnt|didnt|without|nobody|no one|none|neither|no longer)\b/.test(before.split(/,|\b(?:and|but|so|because)\b/).at(-1)!);

const CANNOT_EAT = /\b(?:cant|cannot) (?:eat|have|take|tolerate|digest) /g;
const AVOIDS = new RegExp(
  String.raw`\b(?:` +
    [
      // "Don't avoid peanuts" and "no need to avoid" allow them.
      String.raw`(?<!\b(?:not|dont) )(?:no|without)|(?<!\b(?:not|dont)(?: \w+){0,2} |\bno (?:need|reason) to )(?:avoid(?:ing)?|exclud(?:e|ing)|skip|hold|leave out)`,
      String.raw`nothing (?:with|containing|that (?:has|contains))|free (?:of|from)|not(?= even)`,
      // "Don't add peanuts", "please do not include", "I don't eat", "it should not contain". Not "you don't add peanuts, right?".
      String.raw`(?:(?<!\b(?:you|they) )dont|(?<!\b(?:you|they) do )not|never|doesnt|shouldnt|mustnt) (?:add|include|put|use|want|contain|have|serve|send|order|eat|(?:give|get)(?: me)?)`,
    ].join("|") + ") ", "g");

// ---- Questions: "Is this safe given my nut allergy?" asks about the dish, but it also tells an allergy ----

/** After "allergy" these words name a text or a risk, not somebody's allergy: "a peanut allergy warning". */
const NOTE = "(?:warnings?|alerts?|notices?|labels?|signs?|symbols?|stickers?|icons?|info(?:rmation)?|details?|lists?|statements?|disclaimers?|advice|polic(?:y|ies)|risks?)";
/** These tell no allergy: "is there a peanut allergy warning?", "show me the nut allergy info", "do I have a nut allergy?", "what is a nut allergy?" */
const ASKS_ABOUT_ALLERGY = new RegExp(
  String.raw`\b(?:(?:do|does) (?:i|we|he|she|they|anyone|(?:my|our) \w+) have|what(?:s| is| are)) ${LIST} (?:allerg(?:y|ies)|intolerances?)(?=\W*$| (?:on|in|saved|listed|set)\b)|` +
  String.raw`\b(?:(?:is|are) there|if theres?(?: is| are)?|any|whats?(?: is| are)?|wheres?(?: is| are)?|show|see|read|check|find|(?:do|does|which)(?: \w+){1,3}? (?:have|has))(?: (?:me|us|the|an?|any|your|their))*(?: \w+)?? ${LIST} (?:allerg(?:y|ies)|intolerances?) ${NOTE}\b`, "g");

/** What such a text may hold: "anything", "any information on the menu", "a warning". */
const SAYS_THINGS = String.raw`(?: (?:anything|something|much|more|any|an?|mention|info(?:rmation)?|details?|warnings?|notes?|notices?|(?:on|in) (?:the|its) \w+))*`;
const MY_PROFILE = "my (?:profile|account|order|cart)";
/** "A peanut allergy", "nut allergies", "being allergic to soy". Not "my peanut allergy": that one is told. */
const AN_ALLERGY = String.raw`(?:(?:an?|any|being|having) )*(?!(?:the|my|our|your|his|her|their)\b)(?:${LIST} (?:allerg(?:y|ies)|intolerances?)|allerg(?:y|ies|ic) to ${LIST})`;
/** "Does it say anything about a peanut allergy?" asks what a text says. One such question, wherever it stands in the message. */
const ASKS_WHAT_IT_SAYS = new RegExp(
  String.raw`(?<=^\W{0,3}|[.!?;,:] |\b(?:and|but|so|also|then) )${OPENERS}(?:(?:can|could|would) you )?(?:please )?(?:(?:check|see|confirm|tell me|let me know|i (?:want|need|would like) to know) )?` +
  String.raw`(?:(?:(?:what |if |whether )?(?:does|do|did|has|have)|what|if|whether) (?:it|they|you|(?:the|this|that|your)(?: \w+){1,3}?|${MY_PROFILE}) (?:also |even )?(?:say|says|said|mentions?|states?|have|has|got)|(?:(?:if|whether) )?(?:is there|are there|theres?(?: is| are)?))` +
  String.raw`${SAYS_THINGS} (?:about|on|of|regarding) ${AN_ALLERGY}(?: (?:and|or) ${AN_ALLERGY})*(?: (?:on|in) (?:(?:the|this|its|your) \w+|${MY_PROFILE})| anywhere| here| at all| please)*` +
  String.raw`(?=\W*$|[.!?;,]| (?:and|or|but|so|because|since|as|given|considering|if|i am|im|ive|i have an?|my|also|what|how|which|is|does|can|add|order|show)\b)`, "g",
);
/** The same question about another one: "…? What about a soy allergy?", "…? Or dairy allergies?" */
const ASKS_THE_SAME = new RegExp(String.raw`(?<=^|[.!?;,] )${OPENERS}(?:(?:what|how) about ${AN_ALLERGY}(?=\W*$|[.!?;,])|${AN_ALLERGY}(?=\?))`, "g");

// ---- "…a peanut allergy? What about soy?", "…? I'm allergic to soy", "…? It's for my son": is the rest of the message about the same allergy? ----

const WHO = String.raw`(?:i|we|he|she|they|someone|(?:my|our) \w+)`;
const ANY_ALLERGY = String.raw`(?:(?!severe|serious|bad|strong|big)\w+ )?allerg(?:y|ies)`;
/** "I'm not allergic to it", "nobody here has one", "I have no allergies". Not "I'm not sure if I'm allergic" or "I don't have a severe allergy". */
const DENIES_ALLERGY = new RegExp(
  String.raw`^(?:(?:(?:im|hes|shes|theyre|${WHO} (?:am|is|are)) (?:also |just )?not|i dont think (?:im|${WHO} (?:am|is|are))|(?:nobody|no one|none of \w+)(?: \w+)? (?:is|are)|${WHO} (?:isnt|arent)|not) (?:actually )?allergic(?: to [\w ]+)?|` +
  String.raw`(?:${WHO} (?:actually )?(?:dont|do not|doesnt|does not)(?: actually)? have|(?:nobody|no one|none of \w+)(?: \w+)? (?:has|have)) (?:one|it|that|any|(?:(?:an?|any|that|this) )?${ANY_ALLERGY})|` +
  String.raw`(?:${WHO} (?:have|has) )?no ${ANY_ALLERGY})(?: (?:here|at all|though|myself))*$`,
);
/** "I'm also allergic to soy", "I have it plus a soy allergy": the allergy that was asked about counts too. */
const ONE_MORE = /\b(?:also|too|as well|both)\b/;
const POINTS_BACK = /\b(?:it|that|those|them|these|one|same|mine)\b/;
/** Words that may be about that allergy, even in a question: a person, their safety, or a dish without it. */
const MAY_BE_ABOUT_IT = new RegExp(
  String.raw`\b(?:` +
    [
      String.raw`i|im|ive|me|mine|we|us|he|hes|him|his|she|shes|her|my|our|some(?:one|body)|any(?:one|body)|people|person|guests?|friends?|family|kids?|child(?:ren)?|eat\w*`,
      String.raw`safe\w*|unsafe|ok|okay|fine|suitable|allowed|friendly|allerg(?:y|ies|ic)|react\w*|danger\w*|risk\w*|harm\w*|kill\w*|sick|problem\w*|doctors?|chef|(?<!\bdo )you (?:already )?know|they know|told|guarantee\w*|allergens? free|left out|serious\w*|severe\w*|care\w*|precaution\w*|worr\w*|sure|aware|noted?|handle\w*|traces?|contaminat\w*`,
      String.raw`(?:without|not?|none|free|avoid\w*|remov\w*|skip\w*|swap\w*|replac\w*|leav(?:e|ing)|rid|(?:dont|doesnt|isnt|arent)(?! (?:it|they|this|that|you)\b))(?: \w+){0,2}? (?:it|that|them|those|these|any)|(?:without|none)$`,
      String.raw`instead|(?:something|anything|one) (?:else|different)|(?:another|other|different) (?:ones?|dish|dishes|options?|places?|restaurants?)|alternative\w*|substitut\w*`,
    ].join("|") + String.raw`)(?!\w)`,
);
/** Here "I" and "my" are only part of an order: "get me a dosa", "add it to my cart", "can I order it?", "I'm vegetarian". */
const PART_OF_AN_ORDER = /\b(?:give|get|show|bring|send|find|tell) (?:me|us)\b|\b(?:my|our) (?:cart|order)\b|^(?:can|could|may) (?:i|we) (?=(?:order|get|add|see)\b)|^(?:i want|i need|id like|i would like|im|i am|we are)\b/g;
const ORDERS_FOOD = new RegExp(
  String.raw`^(?:(?:can|could|will|would) (?:you|i|we) |(?:i want|id like|i would like) to |lets )?(?:please )?(?:(?:add|order|get|give|show|bring|send|find|suggest|recommend|search|deliver|check|see|tell me)\b|(?:i want|id like|i would like|ill have) (?:an?|some|something|the|\d+) )`,
);
const WITH_A_CONDITION = /\b(?:if|only|unless|until|which|no|nothing|warn\w*|that (?:\w+nt|is|are|has|have|does|do|will|can|contains?|says?))\b/;
const SMALL_TALK = /^(?:thanks?(?: a lot)?|thank you|(?:i am |im |i was )?(?:only |just )?(?:asking|curious|wondering|checking)|check|tell me|let me know|much|sure|cool|great|nice|perfect|never ?mind|not now|no (?:thanks|problem|worries|hurry|rush))?(?: please| again)*$/;

/** "Hi", "ok" or "and also" at the start of a part. Not "no": "no soy please" says something. */
const OPENING = new RegExp(`^${OPENERS.replace("|no|", "|")}`);
const withoutOpening = (part: string) => `${part} `.replace(OPENING, "").trim();
const isOrder = (text: string) => ORDERS_FOOD.test(text) && !WITH_A_CONDITION.test(text);
const BEGINS_LIKE_A_QUESTION = new RegExp(`^${OPENERS}(?:is|are|do|does|did|has|what|which|any|how|when|where|who|why)\\b`);
/** A question, or a part that begins like one: "does it say anything about peanuts, I'm allergic". */
const isAsked = (c: Clause) => c.kind === "question" || BEGINS_LIKE_A_QUESTION.test(c.text);

/**
 * Is it clear that this part doesn't tell the allergy that was asked about? A question only asks, unless it is about a person or their safety.
 * Anything else has to be something we know: another allergy, a no, an order, a diet, a budget, a time or a thank you.
 */
function tellsSomethingElse(c: Clause, i: number, all: Clause[]): boolean {
  const text = withoutOpening(c.text);
  if (SMALL_TALK.test(text) || DENIES_ALLERGY.test(text)) return true;
  if (text.search(ASKS_WHAT_IT_SAYS) >= 0) return false; // too tangled to be sure
  if (avoidedAllergens(text).length > 0) return !ONE_MORE.test(c.text) && (c.kind === "question" || !POINTS_BACK.test(text)); // "I'm allergic to soy"
  const before = all[i - 1]?.text ?? "";
  if (i > 0 && c.joint !== ". " && text.split(" ").every(isKnown)) return true; // "…, dairy": it belongs to the part before it, which has passed already
  if (/\ballerg/.test(before) && isKnown(text.match(/^not (?:to )?(\w+)$/)?.[1] ?? "")) return true; // "…to soy, not peanuts"
  if (!/\b(?:allerg|react|safe)/.test(text) && (budgetFromText(text) || itemCapFromText(text) || orderDietFromText(text) || eatsEggs(text))) return true; // "my budget is 300", "I don't eat meat"
  if (MAY_BE_ABOUT_IT.test(text.replace(PART_OF_AN_ORDER, ""))) return false;
  if (isAsked(c) || (c.asked && !/^(?:can|could|will|would|may|please)\b/.test(text))) return true; // "what about soy?", but "can you keep that in mind?" is a wish
  if (c.continues && isOrder(withoutOpening(before)) && /^(?:(?:an?|the|some|extra|\d+) [\w ]+|\w+)$/.test(text)) return !WITH_A_CONDITION.test(text); // "add a dosa and a coffee"
  return isOrder(text) || !!dietNamed(dietWords(text)) || etaCapFromText(text) !== undefined;
}

/**
 * Such a question tells no allergy, so it is taken out: "does it say anything about a peanut allergy? I'm allergic to soy" is only about soy.
 * But a missed allergy is worse than one too many. So the question counts, as if it told one, unless every other part of the message is
 * clearly about something else: "it's for my son" or "I was diagnosed last year" may be about this allergy.
 */
function withoutTextQuestions(said: string): string {
  const without = said.replace(ASKS_WHAT_IT_SAYS, "");
  if (without === said) return said;
  const rest = without.replace(ASKS_THE_SAME, (question) => (question.split(/\W+/).some((word) => word && isKnown(word)) ? "" : question));
  return clausesOf(rest).every(tellsSomethingElse) ? rest : said;
}

/** The words that say whose allergy it is. A "don't" belongs to them, so that "I don't have a nut allergy" is still read as a no. */
const WHOSE = [
  "im|i am|we are|hes|he is|shes|she is|theyre|they are|whos|who (?:is|are)|being",
  "my|our|his|her|their|mujhe|hume|hame|mere|meri",
  String.raw`ive|(?:(?:not|dont|doesnt|didnt|never|nobody|no one|none)(?: \w+){0,2}? )?(?:have|has)`,
  "with|given|considering|despite|due to|because of",
  String.raw`(?:safe|ok|okay|fine|good|suitable|alright|bad|dangerous|risky)(?: \w+){0,3}? for`,
].join("|");
const TELLS_ALLERGY = new RegExp(
  String.raw`\b(?:${WHOSE}) (?:[\w-]+,? ){0,7}?(?:allerg(?:y|ies|ic)|intoleran(?:t|ces?)|sensitiv(?:e|ity))\b(?! ${NOTE}\b)|(?<=, )${LIST} allerg(?:y|ies)\W*$|` + // "is this ok, nut allergy?"
    // "Is this ok if I can't eat eggs?" also tells one. "Do you know why I can't eat eggs?" only asks.
    String.raw`(?<!\bwhy )\b(?:i|we|he|she|they|who|(?:my|our) \w+) (?:\w+ )?(?:(?:cant|cannot) (?:eat|have|take|tolerate|digest)|(?:dont|do not|doesnt|never) eat|avoid) `,
);

/** What the message tells: everything but its questions, and from a question the part that begins with "my allergy", "I have…" or "I'm allergic". */
function toldIn(text: string): string {
  const said = withoutTextQuestions(spelling(text)).replace(ASKS_ABOUT_ALLERGY, "");
  const inQuestions = questionsOf(said).map((question) => question.slice(question.match(TELLS_ALLERGY)?.index ?? question.length));
  return [withoutQuestions(said), ...inQuestions].join(". ");
}

// ---- "Does this contain peanuts? I'm allergic": the question names the food, the rest tells the allergy ----

const IT = "(?:it|this|that|them|these|those|both|one|either|any)(?: of (?:them|these|those))?";
const THOUGHT_ENDS = String.raw`(?=\W*$|[,.!?;]| (?:so|and|but|because|please|pls|today|do|does|is|are|can|could)\b)`;
/** An allergy that doesn't say to what: "I'm allergic", "my son is allergic to them", "I have an allergy", "I can't have it". */
const UNNAMED_ALLERGY = new RegExp(
  String.raw`\b(?:(?:im|hes|shes|theyre|${WHO} (?:am|is|are)) (?:(?!(?:not|no|never)\b)\w+ )?allergic(?: to ${IT})?|` +
  String.raw`(?<!\b(?:do|does) )(?:ive|${WHO} (?:have|has))(?: got)? an? (?:(?:bad|severe|serious|strong|real|food) )*allergy(?: to ${IT})?|` +
  String.raw`${WHO} (?:(?:really|just|also|still) )?(?:(?:cant|cannot) (?:eat|have|take|tolerate|digest)|(?:dont|do not|doesnt|never) eat) ${IT})${THOUGHT_ENDS}`,
);
/** "Is there a peanut allergy warning? I have one." */
const HAS_IT = new RegExp(String.raw`(?<!\b(?:do|does) )\b(?:ive|${WHO} (?:(?:do|does|also|really) )?(?:have|has))(?: got)? (?:it|that|one|both|them|those)${THOUGHT_ENDS}`);

/** The allergens that the questions in `text` are about. "Do you have egg fried rice?" asks for a dish, so it names none. */
function askedAbout(text: string): string[] {
  const questions = [...questionsOf(text), ...clausesOf(text).filter(isAsked).map((c) => c.text), ...(text.match(/[^.!?;]+\?/g) ?? [])];
  return questions.flatMap((question) => {
    const words = question.split(/\W+/).filter(Boolean);
    return words.filter((word, i) => {
      const next = words[i + 1];
      if (!isKnown(word) || /^(?:contains?|have|has|comes?)$/.test(next ?? "")) return false; // "does the paneer contain nuts?" is about the nuts
      return !next || NEVER_A_DISH.test(word) || AFTER_ALLERGEN.test(next) || /^(?:and|or|n|aur|free|allerg\w*)$/.test(next);
    });
  });
}

/** What an unnamed allergy is about: the questions before it, or the ones after it if nothing else is named. */
function unnamedAllergy(text: string, namesOne: boolean): string[] {
  const said = spelling(text);
  const match = said.match(UNNAMED_ALLERGY) ?? (/\ballerg/.test(said) ? said.match(HAS_IT) : null);
  if (!match) return [];
  const before = said.slice(0, match.index);
  const sentence = before.split(/[.!?;]+/).at(-1)!;
  // "I don't think I'm allergic" denies it, and "no peanuts, I'm allergic" has named it already.
  if (isDenied(sentence) || clausesOf(sentence).some((c) => !isAsked(c) && c.text.split(/\W+/).some((word) => word && isKnown(word)))) return [];
  const asked = askedAbout(before);
  return asked.length || namesOne ? asked : askedAbout(said.slice(match.index! + match[0].length));
}

/** Everything the user says to avoid in this order: "no peanuts", "don't add nuts", "allergic to both peanuts and eggs", "nut and gluten free". */
export function avoidedAllergens(text: string): Allergen[] {
  const found: string[] = [];
  for (const said of toldIn(text).split(/[.!?;]+/)) {
    for (const [, list] of [FREE, ...HINGLISH_NO].flatMap((pattern) => [...apart(said).matchAll(pattern)])) found.push(...wordsOf(list).filter((word) => ALLERGEN_NAME.test(word)));
    // A denied allergy is taken out, so "I don't have a nut allergy" isn't read as "don't have nuts" below.
    const sentence = said.replace(NO_ALLERGY, "").replace(HAS_ALLERGY, (match, list: string, at: number, all: string) => {
      const words = wordsOf(list);
      if (!isKnown(words.at(-1)!)) return match;
      if (isDenied(all.slice(0, at)) && (!list.includes(",") || /\b(?:and|or)\b[^,]*$/.test(list))) return "";
      found.push(...words.filter(isKnown));
      return match;
    });
    const after = (m: RegExpExecArray) => sentence.slice(m.index + m[0].length);
    for (const m of sentence.matchAll(ALLERGIC_TO)) {
      // "I'm not allergic to nuts, only to eggs" still names one.
      const list = isDenied(sentence.slice(0, m.index)) ? (after(m).split(/\b(?:but|only|just) /)[1] ?? "") : after(m);
      found.push(...listAfter(list, true));
    }
    for (const m of sentence.matchAll(CANNOT_EAT)) found.push(...listAfter(after(m), true));
    for (const m of apart(sentence).matchAll(AVOIDS)) found.push(...listAfter(apart(after(m)), false));
  }
  found.push(...unnamedAllergy(text, found.length > 0));
  return normalizeAllergens(found.map(allergenIn)).allergens;
}
