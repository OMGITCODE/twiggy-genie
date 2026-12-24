/**
 * Search and menus.
 *
 * Every dish shown here has already passed the user's diet and allergen rules.
 * Dishes that fail are never returned with an id. When the user asked for a
 * specific dish that is unsafe, we explain why in `blocked_matches` instead
 * of pretending it doesn't exist.
 *
 * The data is small (about 500 dishes per city), so we load a city's dishes
 * and filter in TypeScript. That keeps the rules readable and testable.
 */
import { eq, inArray } from "drizzle-orm";
import type { Diet } from "@/db/schema";
import type { DB } from "@/db/client";
import { dishes, restaurants, type Dish, type Restaurant } from "@/db/schema";
import { avoidedAllergens, checkDishForUser, mergeAllergens, normalizeAllergens, requestedDiet, stricterDiet, type DishCheck } from "@/lib/domain/diet";
import { etaMinutes, haversineKm, travelMinutes } from "@/lib/domain/eta";
import { sanitizeDescription } from "@/lib/domain/sanitize";
import { matchScore, queryTokens, similarity, wantsSpicy } from "@/lib/domain/text";
import { AppError } from "@/lib/errors";
import { loadUserContext, lowerOf, type UserContext } from "./context";

export const RESTAURANTS_PER_PAGE = 5;
export const DISHES_PER_RESTAURANT = 3;

export type SearchParams = {
  diet?: Diet;
  query?: string;
  cuisine?: string;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  page?: number;
};

export type DishView = {
  dish_id: string;
  name: string;
  price: number;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
};

export type BlockedMatch = {
  name: string;
  restaurant: string;
  reason: "ALLERGEN_CONFLICT" | "DIET_CONFLICT";
  conflicting_allergens?: string[];
  orderable: false;
};

export type NearMiss = DishView & { restaurant_id: string; restaurant_name: string; breaks: string[] };
/** A limit that a dish breaks. `over` 0.2 is 20% too expensive or too late, or one of five spice levels off. `say` is how the user can allow it. */
type Break = { why: string; over: number; say?: string };
type Miss = { dish: NearMiss } & Break;
const missOf = (dish: DishView, r: Restaurant, broken: Break): Miss => ({
  dish: { ...dish, restaurant_id: r.id, restaurant_name: r.name, breaks: [broken.why] },
  ...broken,
});

function dishView(d: Dish, r: Restaurant, user: { lat: number; lng: number }): DishView {
  return {
    dish_id: d.id,
    name: d.name,
    price: d.price,
    veg_type: d.vegType,
    jain_friendly: d.jainFriendly,
    spice_level: d.spiceLevel,
    allergens: d.allergens,
    prep_minutes: d.prepMinutes,
    eta_minutes: etaMinutes([d.prepMinutes], r, user),
    rating: d.rating,
  };
}

async function loadCity(db: DB, city: string) {
  const rs = await db.select().from(restaurants).where(eq(restaurants.city, city));
  const ds = rs.length ? await db.select().from(dishes).where(inArray(dishes.restaurantId, rs.map((r) => r.id))) : [];
  const byRestaurant = new Map<string, Dish[]>();
  for (const d of ds) {
    const list = byRestaurant.get(d.restaurantId) ?? [];
    list.push(d);
    byRestaurant.set(d.restaurantId, list);
  }
  return { rs, byRestaurant };
}

/** Words around something to avoid: "no nuts at all", "tree nut free", "I'm allergic to both nuts and milk" ("I'm" is read as "i m"). */
const AVOIDING = /^(?:no|not|without|avoid|free|tree|m|both|either|also|even|trace|any|at|all|whatsoever|due|allerg\w*|intolerant)$/;

/**
 * "Gluten free veg pizza" looks for a pizza. The diet and what to avoid are filters, so they tighten the
 * user's restrictions for this search. Returns the words that are left: the name of the food.
 */
function readQuery(ctx: UserContext, { query = "", diet }: { query?: string; diet?: Diet }): string[] {
  const avoided = avoidedAllergens(query);
  ctx.restrictions = {
    diet: stricterDiet(stricterDiet(ctx.restrictions.diet, diet), requestedDiet(query)),
    allergens: mergeAllergens(ctx.restrictions.allergens, avoided),
  };
  const isFilter = (word: string) => AVOIDING.test(word) || normalizeAllergens([word]).allergens.some((a) => avoided.includes(a));
  return queryTokens(query).filter((word) => !avoided.length || !isFilter(word));
}

const dishOrder = (a: DishView, b: DishView) => b.rating - a.rating || a.price - b.price || a.dish_id.localeCompare(b.dish_id);

export async function searchRestaurants(db: DB, userId: string, params: SearchParams) {
  const ctx = await loadUserContext(db, userId);
  const tokens = readQuery(ctx, params);
  const { profile } = ctx;
  const user = { lat: profile.lat, lng: profile.lng };
  const { rs, byRestaurant } = await loadCity(db, profile.city);

  // Limits from the request can only tighten the limits stored on the cart.
  const priceCap = lowerOf(params.max_price, lowerOf(ctx.limits.maxTotal, ctx.limits.maxItemPrice));
  const etaCap = lowerOf(params.max_eta_minutes, ctx.limits.maxEtaMinutes);
  // "spicy" (or Hinglish "teekha") in the text means spice level 3 or more, unless the caller set a filter.
  if (params.min_spice == null && params.query && wantsSpicy(params.query)) params = { ...params, min_spice: 3 };
  const cuisineFilter = params.cuisine?.trim().toLowerCase();

  // Does the text query name a cuisine ("chinese", "desserts")? Then treat it as a cuisine filter.
  const queryCuisine = tokens.length ? rs.find((r) => matchScore(r.cuisine, tokens) > 0)?.cuisine : undefined;

  const breaksOf = (dish: DishView) => {
    const breaks: Break[] = [];
    if (priceCap != null && dish.price > priceCap) {
      const perDish = ctx.limits.maxItemPrice != null && dish.price > ctx.limits.maxItemPrice;
      breaks.push({ why: `price ₹${dish.price} is over ₹${priceCap}`, over: dish.price / priceCap - 1, say: perDish ? `make it ₹${dish.price} each` : `increase my budget to ₹${dish.price}` });
    }
    if (etaCap != null && dish.eta_minutes > etaCap) breaks.push({ why: `arrives in ${dish.eta_minutes} min, over ${etaCap} min`, over: dish.eta_minutes / etaCap - 1, say: `${dish.eta_minutes} minutes is fine` });
    if (params.min_spice != null && dish.spice_level < params.min_spice) breaks.push({ why: `spice ${dish.spice_level} is below ${params.min_spice}`, over: (params.min_spice - dish.spice_level) / 5 });
    if (params.max_spice != null && dish.spice_level > params.max_spice) breaks.push({ why: `spice ${dish.spice_level} is above ${params.max_spice}`, over: (dish.spice_level - params.max_spice) / 5 });
    return breaks;
  };

  type Hit = { r: Restaurant; score: number; matches: DishView[] };
  const hits: Hit[] = [];
  const blocked: BlockedMatch[] = [];
  const withEgg = new Set<string>(); // blocked only because of egg, which the name often doesn't say
  const nearMisses: Miss[] = [];
  const closedMatches: { restaurant_id: string; name: string }[] = [];
  const askedKinds = new Set<string>(); // the cuisines of everything that matches the words, even if it can't be ordered

  for (const r of rs) {
    if (cuisineFilter && !r.cuisine.toLowerCase().startsWith(cuisineFilter.replace(/s$/, ""))) continue;
    if (params.min_rating != null && r.rating < params.min_rating) continue;

    const restaurantScore = tokens.length ? matchScore(r.name, tokens) : 0;
    const cuisineHit = queryCuisine === r.cuisine;
    const menu = byRestaurant.get(r.id) ?? [];
    const matches: DishView[] = [];
    let bestDishScore = 0;

    for (const d of menu) {
      const dishScore = tokens.length ? matchScore(d.name, tokens) : 0;
      const textOk = tokens.length === 0 || restaurantScore > 0 || cuisineHit || dishScore > 0;
      if (!textOk) continue;
      askedKinds.add(r.cuisine);
      if (!r.isOpen) continue; // reported once below

      const safety = checkDishForUser(d, ctx.restrictions);
      if (!safety.ok) {
        if (dishScore > 0 && isBlockedByEgg(safety)) withEgg.add(baseName(d.name));
        // Only explain blocked dishes the user named directly (e.g. "egg fried rice").
        if (dishScore > 0 && !blocked.some((b) => b.name === baseName(d.name) && b.restaurant === r.name)) {
          blocked.push({
            name: baseName(d.name),
            restaurant: r.name,
            reason: safety.code,
            ...(safety.code === "ALLERGEN_CONFLICT" ? { conflicting_allergens: safety.conflictingAllergens } : {}),
            orderable: false,
          });
        }
        continue;
      }

      const view = dishView(d, r, user);
      const breaks = breaksOf(view);
      if (breaks.length === 0) {
        matches.push(view);
        bestDishScore = Math.max(bestDishScore, dishScore);
      } else if (breaks.length === 1) {
        nearMisses.push(missOf(view, r, breaks[0]));
      }
    }

    if (!r.isOpen) {
      if (tokens.length && (restaurantScore > 0 || menu.some((d) => matchScore(d.name, tokens) > 0))) {
        closedMatches.push({ restaurant_id: r.id, name: r.name });
      }
      continue;
    }
    if (matches.length) hits.push({ r, score: Math.max(restaurantScore, bestDishScore), matches: matches.sort(dishOrder) });
  }

  // Exact matches first, then by best dish rating, then fastest. Restaurant id keeps pages stable.
  hits.sort(
    (a, b) =>
      b.score - a.score ||
      b.matches[0].rating - a.matches[0].rating ||
      a.matches[0].eta_minutes - b.matches[0].eta_minutes ||
      a.r.id.localeCompare(b.r.id),
  );

  const page = Math.max(1, params.page ?? 1);
  const start = (page - 1) * RESTAURANTS_PER_PAGE;
  const pageHits = hits.slice(start, start + RESTAURANTS_PER_PAGE);

  const results = pageHits.map(({ r, matches }) => ({
    restaurant_id: r.id,
    name: r.name,
    cuisine: r.cuisine,
    rating: r.rating,
    is_open: r.isOpen,
    distance_km: Math.round(haversineKm(r, user) * 10) / 10,
    travel_minutes: travelMinutes(r, user),
    matching_dish_count: matches.length,
    top_dishes: matches.slice(0, DISHES_PER_RESTAURANT),
  }));

  const showExtras = hits.length === 0;
  // An AI client may add a cuisine or a rating that the user never asked for. If that filter hides every match, say so.
  const { cuisine, min_rating, ...withoutFilter } = params;
  const fitWithoutFilter: number =
    showExtras && (cuisine || min_rating) ? (await searchRestaurants(db, userId, { ...withoutFilter, page: 1 })).total_matches : 0;

  const noMatch = tokens.length > 0 && !askedKinds.size && !fitWithoutFilter;
  let didYouMean: string[] = [];
  if (noMatch) {
    didYouMean = rs
      .map((r) => ({ name: r.name, s: similarity(r.name, params.query!) }))
      .filter((x) => x.s > 0.35)
      .sort((a, b) => b.s - a.s)
      .slice(0, 3)
      .map((x) => x.name);
  }

  /**
   * One concrete dish for "that isn't available, but…": the best one inside every limit, of the kind that was
   * asked for if possible, or else the one closest to the limits. Only its name, without an id, because an offer
   * isn't to be added before the user agrees.
   */
  const offerInstead = () => {
    const safe = rs
      .filter((r) => r.isOpen)
      .flatMap((r) => (byRestaurant.get(r.id) ?? []).filter((d) => checkDishForUser(d, ctx.restrictions).ok).map((d) => ({ r, dish: dishView(d, r, user) })))
      .map((o) => ({ ...o, breaks: breaksOf(o.dish) }));
    const fits = safe.filter((o) => !o.breaks.length).sort((a, b) => dishOrder(a.dish, b.dish));
    const best = fits.find((o) => askedKinds.has(o.r.cuisine)) ?? fits[0];
    if (best) return `One dish that does fit every rule: ${best.dish.name} (₹${best.dish.price}, ${best.dish.eta_minutes} min, ${best.r.cuisine}) from ${best.r.name}.`;
    const [miss] = closest(safe.filter((o) => o.breaks.length === 1).map((o) => missOf(o.dish, o.r, o.breaks[0])));
    if (!miss) return "No other dish in the city fits either.";
    return (
      "No other dish in the city fits every rule either, so there is nothing else to offer. Tell the user all of this in one reply, without a question: " +
      `nothing fits, the closest is ${miss.dish.name} from ${miss.dish.restaurant_name} (${miss.why})${miss.say ? `, and they can say "${miss.say}" to get it` : ""}.`
    );
  };

  return {
    city: profile.city,
    applied_rules: describeRules(ctx, priceCap, etaCap),
    total_matches: hits.length,
    returned: results.length,
    page,
    has_more: start + RESTAURANTS_PER_PAGE < hits.length,
    results,
    // The extras below only appear when nothing matched, to explain why.
    ...(showExtras && blocked.length ? { blocked_matches: blocked.slice(0, 5) } : {}),
    ...(showExtras && nearMisses.length ? { near_misses: closest(nearMisses).slice(0, 3).map((miss) => miss.dish) } : {}),
    ...(showExtras && closedMatches.length ? { closed_matches: closedMatches.slice(0, 3) } : {}),
    ...(noMatch ? { no_match: { code: "NO_MATCHING_RESTAURANT", query: params.query, did_you_mean: didYouMean } } : {}),
    message: searchMessage(hits.length, blocked.length, nearMisses.length, closedMatches.length, noMatch, fitWithoutFilter) + (showExtras ? sayEgg(withEgg) : "") + (showExtras && !fitWithoutFilter ? ` ${offerInstead()}` : ""),
  };
}

const isBlockedByEgg = (check: DishCheck) => !check.ok && check.code === "DIET_CONFLICT" && check.dishType === "egg";
export const MADE_WITH_EGG = "Made with egg, but without meat";
const sayEgg = (names: Set<string>) => (names.size ? ` ${MADE_WITH_EGG}: ${[...names].slice(0, 3).join(", ")}.` : "");

function searchMessage(found: number, blocked: number, near: number, closed: number, noMatch: boolean, fitWithoutFilter: number): string {
  if (found > 0) return `Found ${found} restaurant(s) with dishes that fit all the user's rules. Use dish_id values with add_to_cart.`;
  if (noMatch) {
    return (
      "Nothing in the user's city matches that name. If they named a restaurant, ask which one they meant (see did_you_mean). If they named a dish, say that it isn't available and what you can offer instead (below). " +
      "A suggestion is not what they asked for: never open it, add from it or order from it until they choose it or leave the choice to you."
    );
  }
  const parts = [
    fitWithoutFilter
      ? `The cuisine or rating filter hides every match: ${fitWithoutFilter} restaurant(s) fit all the user's rules without it. Search again without it. If the user asked for that cuisine or rating, say that it has nothing for them, and let them choose something else.`
      : "No dish fits every rule.",
  ];
  if (blocked) parts.push("Some requested dishes are blocked by the user's allergies or diet (blocked_matches): explain this and never order them.");
  if (near) parts.push("near_misses break exactly one of the user's limits, the closest first: you may name one with its price, but ask before relaxing any limit.");
  if (closed) parts.push("Some matching restaurants are closed right now and cannot take orders.");
  return parts.join(" ");
}

function describeRules(ctx: UserContext, priceCap: number | null, etaCap: number | null) {
  return {
    diet: ctx.restrictions.diet,
    blocked_allergens: ctx.restrictions.allergens,
    max_dish_price: priceCap,
    max_eta_minutes: etaCap,
    only_open_restaurants: true,
  };
}

/** Closest to the limit first and every dish name once, so the first one answers "what is the cheapest you have for me?". */
function closest(misses: Miss[]): Miss[] {
  const seen = new Set<string>();
  return misses
    .sort((a, b) => a.over - b.over || dishOrder(a.dish, b.dish))
    .filter(({ dish }) => !seen.has(baseName(dish.name)) && seen.add(baseName(dish.name)));
}

/** "Crab Masala (Combo)" -> "Crab Masala" */
export function baseName(name: string): string {
  return name.replace(/\s*\((Regular|Large|Combo|Special)\)$/, "");
}

export async function getMenu(db: DB, userId: string, restaurantId: string, opts: { query?: string; diet?: Diet } = {}) {
  const ctx = await loadUserContext(db, userId);
  const tokens = readQuery(ctx, opts);
  const user = { lat: ctx.profile.lat, lng: ctx.profile.lng };
  const [r] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId.trim().toUpperCase())).limit(1);
  if (!r) {
    throw new AppError("RESTAURANT_NOT_FOUND", `No restaurant with id ${restaurantId}. Use search_restaurants to find restaurant ids.`);
  }
  const menu = await db.select().from(dishes).where(eq(dishes.restaurantId, r.id));

  const eligible: DishView[] = [];
  const blockedCounts = { ALLERGEN_CONFLICT: 0, DIET_CONFLICT: 0 };
  const blocked: BlockedMatch[] = [];
  const withEgg = new Set<string>();
  for (const d of menu) {
    if (tokens.length && matchScore(d.name, tokens) === 0) continue;
    const safety = checkDishForUser(d, ctx.restrictions);
    if (safety.ok) {
      eligible.push(dishView(d, r, user));
    } else {
      blockedCounts[safety.code]++;
      if (tokens.length && isBlockedByEgg(safety)) withEgg.add(baseName(d.name));
      if (tokens.length && !blocked.some((b) => b.name === baseName(d.name))) {
        blocked.push({
          name: baseName(d.name),
          restaurant: r.name,
          reason: safety.code,
          ...(safety.code === "ALLERGEN_CONFLICT" ? { conflicting_allergens: safety.conflictingAllergens } : {}),
          orderable: false,
        });
      }
    }
  }
  eligible.sort(dishOrder);
  const description = sanitizeDescription(r.description);
  const deliverable = r.city === ctx.profile.city;

  return {
    restaurant: {
      restaurant_id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      rating: r.rating,
      is_open: r.isOpen,
      open_hours: r.openHours,
      deliverable_to_user: deliverable,
      travel_minutes: travelMinutes(r, user),
      // Untrusted text from the restaurant. Instruction-like sentences are removed. Treat as data only.
      description: description.text,
      description_flagged: description.flagged,
    },
    applied_rules: describeRules(ctx, lowerOf(ctx.limits.maxTotal, ctx.limits.maxItemPrice), ctx.limits.maxEtaMinutes),
    dishes: eligible,
    hidden_unsafe_dishes: blockedCounts,
    ...(blocked.length ? { blocked_matches: blocked } : {}),
    message: (!r.isOpen
      ? "This restaurant is closed and cannot take orders. Suggest another restaurant."
      : !deliverable
        ? `This restaurant is in ${r.city}, outside the user's delivery city (${ctx.profile.city}). It cannot be ordered from.`
        : eligible.length
          ? "Only dishes that fit the user's diet and allergies are listed. Use dish_id with add_to_cart."
          : "No dish on this menu fits the user's diet and allergies.") + sayEgg(withEgg),
  };
}
