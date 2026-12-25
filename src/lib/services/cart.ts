/**
 * The cart. One per user, one restaurant per cart.
 *
 * Every change runs in a transaction that first locks the user's cart row
 * (SELECT ... FOR UPDATE), so two requests can't edit the same cart at once.
 * Every successful change bumps `version`; an older preview is then stale.
 * If a change would break a rule, nothing is written and the old cart stays.
 */
import { and, eq } from "drizzle-orm";
import type { DB, Queryable, Tx } from "@/db/client";
import { cartItems, cartRequests, carts, dishes, restaurants, type Diet, type Dish, type Restaurant } from "@/db/schema";
import { asksForDiet, avoidedAllergens, checkDishForUser, dietNeeded, isNamedAfterEggs, leavesEggsOpen, mergeAllergens, normalizeAllergens, orderDietFromText, requestedDiet, stricterDiet, wantsVeganOrder } from "@/lib/domain/diet";
import { etaMinutes } from "@/lib/domain/eta";
import { asksToKeepCart, asksToKeepLimits, asksToRaiseBudget, asksToRaiseItemCap, asksToRelaxEta, asksToStartOver, budgetFromText, etaCapFromText, itemCapFromText } from "@/lib/domain/limits";
import { AppError } from "@/lib/errors";
import { loadUserContext, lowerOf, type UserContext } from "./context";

type CartRow = typeof carts.$inferSelect;

export const HIGH_VALUE_THRESHOLD = 2000;
export const MAX_QUANTITY = 50;

/** Locks (and if needed creates) the user's cart row for the rest of the transaction. */
export async function lockCart(tx: Tx, userId: string): Promise<CartRow> {
  await tx.insert(carts).values({ userId }).onConflictDoNothing({ target: carts.userId });
  const [cart] = await tx.select().from(carts).where(eq(carts.userId, userId)).for("update");
  return cart;
}

type Line = { dish: Dish; quantity: number };

async function loadLines(tx: Queryable, cartId: string): Promise<Line[]> {
  const rows = await tx
    .select({ dish: dishes, quantity: cartItems.quantity })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.cartId, cartId))
    .orderBy(cartItems.dishId);
  return rows;
}

async function loadRestaurant(tx: Queryable, id: string | null): Promise<Restaurant | null> {
  if (!id) return null;
  const [r] = await tx.select().from(restaurants).where(eq(restaurants.id, id)).limit(1);
  return r ?? null;
}

export function totalOf(lines: { dish: { price: number }; quantity: number }[]): number {
  return lines.reduce((sum, l) => sum + l.dish.price * l.quantity, 0);
}

/** All problems with a cart, given the user's rules. Empty list = the cart is fine. */
export function cartProblems(
  lines: Line[],
  restaurant: Restaurant | null,
  ctx: UserContext,
  limits: { maxTotal: number | null; maxEtaMinutes: number | null },
): AppError[] {
  const problems: AppError[] = [];
  if (!restaurant || lines.length === 0) return problems;
  if (!restaurant.isOpen) {
    problems.push(new AppError("RESTAURANT_CLOSED", `${restaurant.name} is closed and can't take orders. Clear the cart and pick another restaurant.`));
  }
  if (restaurant.city !== ctx.profile.city) {
    problems.push(new AppError("OUT_OF_DELIVERY_AREA", `${restaurant.name} is in ${restaurant.city}; the user gets deliveries in ${ctx.profile.city}.`));
  }
  for (const { dish } of lines) {
    const check = checkDishForUser(dish, ctx.restrictions);
    if (!check.ok) {
      problems.push(
        check.code === "ALLERGEN_CONFLICT"
          ? new AppError("ALLERGEN_CONFLICT", `${dish.name} contains ${check.conflictingAllergens.join(", ")}, which the user must avoid. Remove it.`, { dish_id: dish.id, conflicting_allergens: check.conflictingAllergens })
          : new AppError("DIET_CONFLICT", `${dish.name} is ${dish.vegType}, which doesn't fit the user's ${check.diet} diet. Remove it.`, { dish_id: dish.id }),
      );
    }
  }
  const unitCap = ctx.limits.maxItemPrice;
  if (unitCap != null && lines.some(({ dish }) => dish.price > unitCap)) {
    problems.push(new AppError("BUDGET_EXCEEDED", `Each dish must cost at most ₹${unitCap}.`, { max_item_price: unitCap }));
  }
  const total = totalOf(lines);
  if (limits.maxTotal != null && total > limits.maxTotal) {
    problems.push(new AppError("BUDGET_EXCEEDED", `The total ₹${total} is over the user's limit of ₹${limits.maxTotal}.`, { total, max_total: limits.maxTotal }));
  }
  const eta = etaMinutes(lines.map((l) => l.dish.prepMinutes), restaurant, ctx.profile);
  if (limits.maxEtaMinutes != null && eta > limits.maxEtaMinutes) {
    problems.push(new AppError("ETA_EXCEEDED", `Delivery would take ${eta} min, over the user's limit of ${limits.maxEtaMinutes} min.`, { eta_minutes: eta, max_eta_minutes: limits.maxEtaMinutes }));
  }
  return problems;
}

export function activeLimits(cart: CartRow, ctx: UserContext) {
  return {
    diet: ctx.restrictions.diet,
    blocked_allergens: ctx.restrictions.allergens,
    max_total: cart.maxTotal,
    max_item_price: cart.maxItemPrice,
    max_eta_minutes: cart.maxEtaMinutes,
    default_budget: ctx.profile.defaultBudget,
  };
}

export type CartView = Awaited<ReturnType<typeof buildCartView>>;

async function buildCartView(tx: Queryable, cart: CartRow, ctx: UserContext) {
  const lines = await loadLines(tx, cart.id);
  const restaurant = await loadRestaurant(tx, lines.length ? cart.restaurantId : null);
  const total = totalOf(lines);
  const eta = restaurant ? etaMinutes(lines.map((l) => l.dish.prepMinutes), restaurant, ctx.profile) : null;
  const problems = cartProblems(lines, restaurant, ctx, cart);
  const warnings: string[] = problems.map((p) => `${p.code}: ${p.message}`);
  if (ctx.profile.defaultBudget != null && total > ctx.profile.defaultBudget) {
    warnings.push(`OVER_DEFAULT_BUDGET: ₹${total} is above the user's usual budget of ₹${ctx.profile.defaultBudget}. Mention it in the preview.`);
  }
  if (total > HIGH_VALUE_THRESHOLD) {
    warnings.push(`HIGH_VALUE: ₹${total} is above ₹${HIGH_VALUE_THRESHOLD}; placing it will need a second confirmation.`);
  }
  return {
    cart_version: cart.version,
    restaurant: restaurant ? { restaurant_id: restaurant.id, name: restaurant.name, is_open: restaurant.isOpen } : null,
    items: lines.map(({ dish, quantity }) => ({
      dish_id: dish.id,
      name: dish.name,
      unit_price: dish.price,
      quantity,
      line_total: dish.price * quantity,
      spice_level: dish.spiceLevel,
      allergens: dish.allergens,
    })),
    total,
    eta_minutes: eta,
    active_limits: activeLimits(cart, ctx),
    can_checkout: lines.length > 0 && problems.length === 0,
    warnings,
  };
}

export async function viewCart(db: DB, userId: string) {
  return db.transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    return buildCartView(tx, cart, await loadUserContext(tx, userId));
  });
}

/** Is a price limit saved for this order, on the total or per dish? */
export async function hasSpendingCap(db: DB, userId: string): Promise<boolean> {
  const [cart] = await db.select({ maxTotal: carts.maxTotal, maxItemPrice: carts.maxItemPrice }).from(carts).where(eq(carts.userId, userId)).limit(1);
  return cart?.maxTotal != null || cart?.maxItemPrice != null;
}

/** Optional limits a client can pass along with a change. They can only make the rules stricter. */
export type InlineLimits = { diet?: Diet; max_item_price?: number; max_total?: number; extra_allergens?: string[]; max_eta_minutes?: number };

function parseExtraAllergens(list: string[] | undefined): string[] {
  if (!list?.length) return [];
  const { allergens, unknown } = normalizeAllergens(list);
  if (unknown.length) {
    throw new AppError("VALIDATION_ERROR", `Unknown allergen(s): ${unknown.join(", ")}. Known: dairy, gluten, soy, peanut, tree_nut, egg, shellfish.`);
  }
  return allergens;
}

function hasLimits(inline: InlineLimits | undefined): inline is InlineLimits {
  return !!inline && (inline.diet != null || inline.max_item_price != null || inline.max_total != null || !!inline.extra_allergens?.length || inline.max_eta_minutes != null);
}

/**
 * Writes limits the user just stated (they can only get tighter) onto the
 * already locked cart row. It does NOT bump the version: the caller bumps it
 * once for the whole change. Returns the updated row and whether anything changed.
 */
async function applyInlineLimits(tx: Tx, cart: CartRow, inline: InlineLimits | undefined): Promise<{ cart: CartRow; changed: boolean }> {
  if (!hasLimits(inline)) return { cart, changed: false };
  const extra = parseExtraAllergens(inline.extra_allergens);
  const diet = stricterDiet(cart.orderDiet ?? "nonveg", inline.diet);
  const next = {
    orderDiet: diet === "nonveg" ? null : diet,
    maxItemPrice: lowerOf(cart.maxItemPrice, inline.max_item_price),
    maxTotal: lowerOf(cart.maxTotal, inline.max_total),
    maxEtaMinutes: lowerOf(cart.maxEtaMinutes, inline.max_eta_minutes),
    extraAllergens: mergeAllergens(cart.extraAllergens, extra),
  };
  const changed =
    next.orderDiet !== cart.orderDiet || next.maxItemPrice !== cart.maxItemPrice ||
    next.maxTotal !== cart.maxTotal || next.maxEtaMinutes !== cart.maxEtaMinutes || next.extraAllergens.join() !== cart.extraAllergens.join();
  if (!changed) return { cart, changed };
  const [updated] = await tx.update(carts).set(next).where(eq(carts.id, cart.id)).returning();
  return { cart: updated, changed };
}

/**
 * Runs `work` with the newly stated limits already saved. If `work` refuses
 * (an AppError), the refused change is rolled back but the limits are kept and
 * the version goes up once, so a cap like "under 300" is remembered even when
 * the ₹350 dish that came with it is refused. Other errors roll back everything.
 */
async function withInlineLimits<T>(
  tx: Tx,
  cart: CartRow,
  inline: InlineLimits | undefined,
  work: (sp: Tx, cart: CartRow, limitsChanged: boolean) => Promise<T>,
): Promise<{ ok: T } | { refused: AppError }> {
  // Validate first (unknown allergen names), before anything is written.
  if (hasLimits(inline)) parseExtraAllergens(inline.extra_allergens);
  const { cart: limited, changed } = await applyInlineLimits(tx, cart, inline);
  try {
    // A savepoint: a refusal inside undoes only the change, not the limits above.
    return { ok: await tx.transaction((sp) => work(sp, limited, changed)) };
  } catch (err) {
    if (!(err instanceof AppError) || !changed) throw err;
    await tx.update(carts).set({ version: cart.version + 1, updatedAt: new Date() }).where(eq(carts.id, cart.id));
    return { refused: err };
  }
}

/** Optional retry key: the same request_id for the same operation changes the cart only once. */
export type Idempotency = { requestId?: string; operation: string };

/**
 * Runs one cart change under one lock, in this order:
 *   1. lock the cart row,
 *   2. a repeated request_id returns the current cart (nothing changes, limits included),
 *   3. a stale expected_cart_version is refused (nothing changes, limits included),
 *   4. limits stated with this request are saved,
 *   5. `change` computes the new lines, the whole new cart is validated, then written,
 *   6. the version goes up exactly once.
 */
export async function mutateCart(
  db: DB,
  userId: string,
  expectedVersion: number | undefined,
  change: (lines: Map<string, Line>, cart: CartRow, ctx: UserContext, tx: Tx) => Promise<void>,
  idem?: Idempotency,
  inline?: InlineLimits,
) {
  const outcome = await db.transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    const requestId = idem?.requestId?.trim();
    if (requestId) {
      // Checked before the version check, so a retry that carries the ORIGINAL
      // expected_cart_version is recognised as a retry, not as a stale request.
      const [seen] = await tx
        .select()
        .from(cartRequests)
        .where(and(eq(cartRequests.userId, userId), eq(cartRequests.requestId, requestId)))
        .limit(1);
      if (seen) {
        if (seen.operation !== idem!.operation) {
          throw new AppError("VALIDATION_ERROR", `request_id ${requestId} was already used for ${seen.operation}. Use a new request_id for a new change.`);
        }
        const ctx = await loadUserContext(tx, userId);
        return { ok: { ...(await buildCartView(tx, cart, ctx)), replayed: true } };
      }
    }
    // Compared with the version BEFORE this request touches anything.
    if (expectedVersion != null && expectedVersion !== cart.version) {
      throw new AppError("CART_CHANGED", `The cart changed (now version ${cart.version}). Call view_cart and try again.`, { cart_version: cart.version }, 409);
    }
    return withInlineLimits(tx, cart, inline, async (sp, limited) => {
      const tx = sp; // everything below runs inside the savepoint
      const ctx = await loadUserContext(tx, userId); // sees the limits saved just above
      const current = await loadLines(tx, cart.id);
      const lines = new Map(current.map((l) => [l.dish.id, { ...l }]));
      await change(lines, limited, ctx, tx);

      const next = [...lines.values()].filter((l) => l.quantity > 0);
      const restaurantId = next[0]?.dish.restaurantId ?? null;
      const restaurant = await loadRestaurant(tx, restaurantId);
      const problems = cartProblems(next, restaurant, ctx, limited);
      if (problems.length) throw problems[0]; // the old items stay as they were

      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      if (next.length) {
        await tx.insert(cartItems).values(next.map((l) => ({ cartId: cart.id, dishId: l.dish.id, quantity: l.quantity })));
      }
      const [updated] = await tx
        .update(carts)
        .set({ restaurantId, version: cart.version + 1, updatedAt: new Date() })
        .where(eq(carts.id, cart.id))
        .returning();
      if (requestId) await tx.insert(cartRequests).values({ userId, requestId, operation: idem!.operation });
      return { ...(await buildCartView(tx, updated, ctx)), replayed: false };
    });
  });
  if ("refused" in outcome) throw outcome.refused;
  return outcome.ok;
}

export async function findDish(tx: Tx, dishId: string): Promise<Dish> {
  const [dish] = await tx.select().from(dishes).where(eq(dishes.id, dishId.trim().toUpperCase())).limit(1);
  if (!dish) throw new AppError("DISH_NOT_FOUND", `No dish with id ${dishId}. Use search_restaurants or get_menu to find dish ids.`, {}, 404);
  return dish;
}

/** Checks a single dish before it goes in, so the error names the exact problem. */
export async function assertCanAdd(tx: Tx, dish: Dish, ctx: UserContext, lines: Map<string, Line>) {
  const [restaurant] = await tx.select().from(restaurants).where(eq(restaurants.id, dish.restaurantId));
  if (!restaurant.isOpen) {
    throw new AppError("RESTAURANT_CLOSED", `${restaurant.name} is closed and can't take orders. Suggest a dish from an open restaurant.`);
  }
  if (restaurant.city !== ctx.profile.city) {
    throw new AppError("OUT_OF_DELIVERY_AREA", `${restaurant.name} is in ${restaurant.city}; the user gets deliveries in ${ctx.profile.city}.`);
  }
  const check = checkDishForUser(dish, ctx.restrictions);
  if (!check.ok) {
    throw check.code === "ALLERGEN_CONFLICT"
      ? new AppError("ALLERGEN_CONFLICT", `${dish.name} contains ${check.conflictingAllergens.join(", ")}, which the user must avoid. It cannot be added. Offer a safe alternative.`, { conflicting_allergens: check.conflictingAllergens })
      : new AppError("DIET_CONFLICT", `${dish.name} is ${dish.vegType}, which doesn't fit the user's ${check.diet} diet. It cannot be added.`);
  }
  const other = [...lines.values()].find((l) => l.quantity > 0 && l.dish.restaurantId !== dish.restaurantId);
  if (other) {
    throw new AppError(
      "DIFFERENT_RESTAURANT",
      `The cart has items from another restaurant. A cart holds one restaurant. Ask the user before calling clear_cart.`,
      { cart_restaurant_id: other.dish.restaurantId },
    );
  }
}

export async function addToCart(
  db: DB,
  userId: string,
  input: { dish_id: string; quantity?: number; expected_cart_version?: number; request_id?: string } & InlineLimits,
) {
  const qty = input.quantity ?? 1;
  return mutateCart(db, userId, input.expected_cart_version, async (lines, _cart, ctx, tx) => {
    const dish = await findDish(tx, input.dish_id);
    await assertCanAdd(tx, dish, ctx, lines);
    const existing = lines.get(dish.id);
    const quantity = (existing?.quantity ?? 0) + qty;
    if (quantity > MAX_QUANTITY) throw new AppError("VALIDATION_ERROR", `At most ${MAX_QUANTITY} of one dish per order.`);
    lines.set(dish.id, { dish, quantity });
  }, { requestId: input.request_id, operation: "add_to_cart" }, input);
}

/** Sets the final quantity (0 removes). Absolute, so a retried call does no harm. */
export async function updateCartItem(db: DB, userId: string, input: { dish_id: string; quantity: number; expected_cart_version?: number }) {
  return mutateCart(db, userId, input.expected_cart_version, async (lines) => {
    const id = input.dish_id.trim().toUpperCase();
    const line = lines.get(id);
    if (!line) throw new AppError("ITEM_NOT_IN_CART", `${input.dish_id} is not in the cart. Call view_cart to see the items.`);
    if (input.quantity > MAX_QUANTITY) throw new AppError("VALIDATION_ERROR", `At most ${MAX_QUANTITY} of one dish per order.`);
    line.quantity = input.quantity;
  });
}

/** Swaps one dish for another in one step. If the new dish fails any rule, the original stays. */
export async function replaceCartItem(
  db: DB,
  userId: string,
  input: { old_dish_id: string; new_dish_id: string; quantity?: number; expected_cart_version?: number },
) {
  return mutateCart(db, userId, input.expected_cart_version, async (lines, _cart, ctx, tx) => {
    const oldId = input.old_dish_id.trim().toUpperCase();
    const old = lines.get(oldId);
    if (!old) throw new AppError("ITEM_NOT_IN_CART", `${input.old_dish_id} is not in the cart. Call view_cart to see the items.`);
    const dish = await findDish(tx, input.new_dish_id);
    lines.delete(oldId);
    await assertCanAdd(tx, dish, ctx, lines);
    const quantity = input.quantity ?? old.quantity;
    const combined = (lines.get(dish.id)?.quantity ?? 0) + quantity;
    if (combined > MAX_QUANTITY) throw new AppError("VALIDATION_ERROR", `At most ${MAX_QUANTITY} of one dish per order.`);
    lines.set(dish.id, { dish, quantity: combined });
  });
}

/**
 * Empties the cart; old previews become invalid. The user's limits stay, otherwise
 * "clear the cart, then add the ₹184 dish" would be a way around "under 150". They
 * reset only when the user's own words ask to start over, or after an order.
 */
export async function clearCart(db: DB, userId: string, userRequest?: string) {
  if (asksToKeepCart(userRequest)) throw new AppError("VALIDATION_ERROR", "The user asked to keep the cart, so nothing was removed. Ask them first if they want to clear it.");
  return db.transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    const text = userRequest ?? "";
    const startsOver = asksToStartOver(text);
    const budget = startsOver ? budgetFromText(text) : null;
    const { profile } = await loadUserContext(tx, userId);
    const said = startsOver ? { ...statedLimits(text, profile.diet, true), max_total: budget && budget.kind !== "remove" ? budget.amount : undefined } : undefined;
    if (startsOver && !asksToKeepLimits(text)) {
      await resetCart(tx, cart, said);
    } else {
      await applyInlineLimits(tx, cart, said); // "start over, same budget, no peanuts": the old limits stay and the new ones are added
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      await tx.update(carts).set({ restaurantId: null, version: cart.version + 1, updatedAt: new Date() }).where(eq(carts.id, cart.id));
    }
    const [fresh] = await tx.select().from(carts).where(eq(carts.id, cart.id));
    return buildCartView(tx, fresh, await loadUserContext(tx, userId));
  });
}

export async function resetCart(tx: Tx, cart: CartRow, limits: InlineLimits = {}) {
  await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
  await tx
    .update(carts)
    .set({
      restaurantId: null, maxTotal: limits.max_total ?? null, maxEtaMinutes: limits.max_eta_minutes ?? null,
      extraAllergens: parseExtraAllergens(limits.extra_allergens), orderDiet: limits.diet ?? null,
      maxItemPrice: limits.max_item_price ?? null, version: cart.version + 1, updatedAt: new Date(),
    })
    .where(eq(carts.id, cart.id));
}

/**
 * The one deliberate way to change limits. Making a limit tighter always works.
 * Raising or removing a cap needs `user_request`: the user's own words, which must
 * clearly ask for that exact change (src/lib/domain/limits.ts). "Anything is fine"
 * or "suggest something else" is not permission to spend more.
 * Extra allergens can only be added here. Any change bumps the version, so the
 * user sees a fresh preview.
 */
export async function setCartLimits(
  db: DB,
  userId: string,
  input: { diet?: Diet; max_item_price?: number | null; max_total?: number | null; max_eta_minutes?: number | null; extra_allergens?: string[]; user_request?: string },
) {
  const extra = parseExtraAllergens(input.extra_allergens);
  return db.transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    const looser = (now: number | null, next: number | null | undefined) => next !== undefined && now != null && (next === null || next > now);
    if (looser(cart.maxTotal, input.max_total) && !asksToRaiseBudget(input.user_request, input.max_total ?? null)) {
      throw new AppError(
        "LIMIT_RAISE_NOT_ALLOWED",
        `The user's spending cap is ₹${cart.maxTotal} and it stays. Accepting an alternative is not permission to spend more: offer something within ₹${cart.maxTotal}, ` +
          `or ask the user. Only if they clearly say so (for example "${input.max_total ? `increase my budget to ₹${input.max_total}` : "remove my budget"}"), call set_cart_limits again with their exact words in user_request.`,
        { max_total: cart.maxTotal },
      );
    }
    if (looser(cart.maxEtaMinutes, input.max_eta_minutes) && !asksToRelaxEta(input.user_request, input.max_eta_minutes ?? null)) {
      throw new AppError(
        "LIMIT_RAISE_NOT_ALLOWED",
        `The user's delivery-time limit is ${cart.maxEtaMinutes} minutes and it stays. Ask the user first, then send their exact words in user_request (for example "${input.max_eta_minutes ? `${input.max_eta_minutes} minutes is fine` : "remove the time limit"}").`,
        { max_eta_minutes: cart.maxEtaMinutes },
      );
    }
    if (looser(cart.maxItemPrice, input.max_item_price) && !asksToRaiseItemCap(input.user_request, input.max_item_price ?? null)) {
      throw new AppError(
        "LIMIT_RAISE_NOT_ALLOWED",
        `The user's price limit is ₹${cart.maxItemPrice} per dish and it stays. Offer a dish within it, or ask the user first and send their exact words in user_request (for example "${input.max_item_price ? `make it ₹${input.max_item_price} each` : "remove the per-dish limit"}").`,
        { max_item_price: cart.maxItemPrice },
      );
    }
    if (input.diet && isLooserDiet(input.diet, cart.orderDiet) && !asksForDiet(input.user_request, input.diet)) {
      throw new AppError(
        "LIMIT_RAISE_NOT_ALLOWED",
        `The user asked for a ${cart.orderDiet} order and it stays. Offer a ${cart.orderDiet} dish, or ask the user first and send their exact words in user_request (for example "${input.diet} is fine today").`,
        { diet: cart.orderDiet },
      );
    }
    const [updated] = await tx
      .update(carts)
      .set({
        orderDiet: input.diet === undefined ? cart.orderDiet : input.diet === "nonveg" ? null : input.diet,
        maxItemPrice: input.max_item_price === undefined ? cart.maxItemPrice : input.max_item_price,
        maxTotal: input.max_total === undefined ? cart.maxTotal : input.max_total,
        maxEtaMinutes: input.max_eta_minutes === undefined ? cart.maxEtaMinutes : input.max_eta_minutes,
        extraAllergens: mergeAllergens(cart.extraAllergens, extra),
        version: cart.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(carts.id, cart.id))
      .returning();
    return buildCartView(tx, updated, await loadUserContext(tx, userId));
  });
}

/** Would this diet allow more than the one saved for the order? */
const isLooserDiet = (next: Diet, saved: Diet | null) => saved != null && next !== saved && stricterDiet(next, saved) === saved;

/**
 * The limits in one message. A message that starts over describes the whole new order, so any diet in it counts.
 * `known` is the diet we already have. If it is without meat, "I don't eat meat" adds nothing to it: an eggetarian keeps the eggs.
 */
function statedLimits(text: string, known: Diet, startsOver = false): InlineLimits {
  const diet = (startsOver ? requestedDiet(text) : undefined) ?? orderDietFromText(text);
  // The menu has no vegan label. Vegetarian without dairy is the closest that the data can check (genie/vegan.ts tells the user).
  const vegan = wantsVeganOrder(text);
  return {
    diet: vegan ? "veg" : known !== "nonveg" && leavesEggsOpen(text) ? undefined : diet,
    max_item_price: itemCapFromText(text),
    extra_allergens: vegan ? mergeAllergens(avoidedAllergens(text), ["dairy"]) : avoidedAllergens(text),
    max_eta_minutes: etaCapFromText(text),
  };
}

/**
 * Genie calls this with every user message BEFORE the model runs, so a stated limit is
 * saved even if the model forgets it. "Under 150" or "only veg" can only tighten a limit.
 * "Increase my budget to 200" or "add a chicken dish too" changes it, through the same check
 * as every other client. Returns the limits now saved on the cart.
 */
export async function applyStatedBudget(db: DB, userId: string, message: string) {
  const userText = message.slice(0, 2000); // enough for any order, and a pasted book can't keep the server busy
  if (asksToStartOver(userText)) {
    const { active_limits } = await clearCart(db, userId, userText);
    if (!asksToKeepLimits(userText)) return active_limits;
  }
  const said = budgetFromText(userText);
  const { profile, limits, restrictions } = await loadUserContext(db, userId);
  const inline = statedLimits(userText, restrictions.diet);
  inline.extra_allergens = inline.extra_allergens?.filter((a) => !profile.allergens.includes(a));
  // "I don't eat meat" keeps eggs out until we know more. An Egg Biryani in the cart tells us.
  if (inline.diet && leavesEggsOpen(userText) && (await viewCart(db, userId)).items.some((item) => isNamedAfterEggs(item.name))) inline.diet = "eggetarian";
  if (said?.kind === "cap") inline.max_total = said.amount;
  if (hasLimits(inline)) await tightenCartLimits(db, userId, inline);

  const change: Parameters<typeof setCartLimits>[2] = {};
  if (said && said.kind !== "cap") {
    const next = said.kind === "remove" ? null : said.amount;
    if (limits.maxTotal !== next) change.max_total = next;
  }
  if (limits.maxItemPrice != null) {
    const next = asksToRaiseItemCap(userText, null) ? null : inline.max_item_price;
    if (next === null || (next && next > limits.maxItemPrice && asksToRaiseItemCap(userText, next))) change.max_item_price = next;
  }
  const needs = dietNeeded(userText);
  if (needs && isLooserDiet(needs, limits.orderDiet)) change.diet = needs;
  if (Object.keys(change).length) await setCartLimits(db, userId, { ...change, user_request: userText });
  return (await viewCart(db, userId)).active_limits;
}

/**
 * Saves limits the user stated while Genie was only searching ("a dessert under 150"),
 * so the server still enforces them in the next turn, when an alternative is picked.
 * Like inline limits they can only get tighter; the version goes up only if something changed.
 * Returns the new cart version, or null when nothing changed.
 */
export async function tightenCartLimits(db: DB, userId: string, inline: InlineLimits): Promise<number | null> {
  return db.transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    const { changed } = await applyInlineLimits(tx, cart, inline);
    if (!changed) return null;
    await tx.update(carts).set({ version: cart.version + 1, updatedAt: new Date() }).where(eq(carts.id, cart.id));
    return cart.version + 1;
  });
}

export { buildCartView, loadLines, loadRestaurant, withInlineLimits };
export type { Line };
