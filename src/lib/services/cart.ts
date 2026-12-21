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
import { cartItems, cartRequests, carts, dishes, restaurants, type Dish, type Restaurant } from "@/db/schema";
import { checkDishForUser, mergeAllergens, normalizeAllergens } from "@/lib/domain/diet";
import { etaMinutes } from "@/lib/domain/eta";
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
    active_limits: {
      diet: ctx.restrictions.diet,
      blocked_allergens: ctx.restrictions.allergens,
      max_total: cart.maxTotal,
      max_eta_minutes: cart.maxEtaMinutes,
      default_budget: ctx.profile.defaultBudget,
    },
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

/** Optional limits a client can pass along with a change. They can only make the rules stricter. */
export type InlineLimits = { max_total?: number; extra_allergens?: string[]; max_eta_minutes?: number };

function parseExtraAllergens(list: string[] | undefined): string[] {
  if (!list?.length) return [];
  const { allergens, unknown } = normalizeAllergens(list);
  if (unknown.length) {
    throw new AppError("VALIDATION_ERROR", `Unknown allergen(s): ${unknown.join(", ")}. Known: dairy, gluten, soy, peanut, tree_nut, egg, shellfish.`);
  }
  return allergens;
}

/**
 * Saves tighter limits in their own small transaction, so a stated cap is
 * remembered even when the change that came with it is refused.
 */
async function tightenLimits(db: DB, userId: string, inline: InlineLimits | undefined): Promise<void> {
  if (!inline || (inline.max_total == null && !inline.extra_allergens?.length && inline.max_eta_minutes == null)) return;
  const extra = parseExtraAllergens(inline.extra_allergens);
  await db.transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    const next = {
      maxTotal: lowerOf(cart.maxTotal, inline.max_total),
      maxEtaMinutes: lowerOf(cart.maxEtaMinutes, inline.max_eta_minutes),
      extraAllergens: mergeAllergens(cart.extraAllergens, extra),
    };
    const changed =
      next.maxTotal !== cart.maxTotal ||
      next.maxEtaMinutes !== cart.maxEtaMinutes ||
      next.extraAllergens.join() !== cart.extraAllergens.join();
    if (changed) {
      await tx.update(carts).set({ ...next, version: cart.version + 1, updatedAt: new Date() }).where(eq(carts.id, cart.id));
    }
  });
}

/**
 * Runs one cart change: lock, check the optional expected version, let
 * `change` compute the new lines, validate the whole new cart, then write.
 */
/** Optional retry key: the same request_id for the same operation changes the cart only once. */
export type Idempotency = { requestId?: string; operation: string };

export async function mutateCart(
  db: DB,
  userId: string,
  expectedVersion: number | undefined,
  change: (lines: Map<string, Line>, cart: CartRow, ctx: UserContext, tx: Tx) => Promise<void>,
  idem?: Idempotency,
) {
  return db.transaction(async (tx) => {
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
        return { ...(await buildCartView(tx, cart, ctx)), replayed: true };
      }
    }
    if (expectedVersion != null && expectedVersion !== cart.version) {
      throw new AppError("CART_CHANGED", `The cart changed (now version ${cart.version}). Call view_cart and try again.`, { cart_version: cart.version }, 409);
    }
    const ctx = await loadUserContext(tx, userId);
    const current = await loadLines(tx, cart.id);
    const lines = new Map(current.map((l) => [l.dish.id, { ...l }]));
    await change(lines, cart, ctx, tx);

    const next = [...lines.values()].filter((l) => l.quantity > 0);
    const restaurantId = next[0]?.dish.restaurantId ?? null;
    const restaurant = await loadRestaurant(tx, restaurantId);
    const problems = cartProblems(next, restaurant, ctx, cart);
    if (problems.length) throw problems[0]; // nothing written: the old cart stays as it was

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
  await tightenLimits(db, userId, input);
  const qty = input.quantity ?? 1;
  return mutateCart(db, userId, input.expected_cart_version, async (lines, _cart, ctx, tx) => {
    const dish = await findDish(tx, input.dish_id);
    await assertCanAdd(tx, dish, ctx, lines);
    const existing = lines.get(dish.id);
    const quantity = (existing?.quantity ?? 0) + qty;
    if (quantity > MAX_QUANTITY) throw new AppError("VALIDATION_ERROR", `At most ${MAX_QUANTITY} of one dish per order.`);
    lines.set(dish.id, { dish, quantity });
  }, { requestId: input.request_id, operation: "add_to_cart" });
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
    lines.set(dish.id, { dish, quantity: (lines.get(dish.id)?.quantity ?? 0) + quantity });
  });
}

/** Empties the cart and resets the temporary limits. Old previews become invalid. */
export async function clearCart(db: DB, userId: string) {
  return db.transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    await resetCart(tx, cart);
    const [fresh] = await tx.select().from(carts).where(eq(carts.id, cart.id));
    return buildCartView(tx, fresh, await loadUserContext(tx, userId));
  });
}

export async function resetCart(tx: Tx, cart: CartRow) {
  await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
  await tx
    .update(carts)
    .set({ restaurantId: null, maxTotal: null, maxEtaMinutes: null, extraAllergens: [], version: cart.version + 1, updatedAt: new Date() })
    .where(eq(carts.id, cart.id));
}

/**
 * The one deliberate way to change limits, including raising or removing a
 * spending cap. Extra allergens can only be added here (clear_cart resets them).
 * Any change bumps the version, so the user sees a fresh preview.
 */
export async function setCartLimits(
  db: DB,
  userId: string,
  input: { max_total?: number | null; max_eta_minutes?: number | null; extra_allergens?: string[] },
) {
  const extra = parseExtraAllergens(input.extra_allergens);
  return db.transaction(async (tx) => {
    const cart = await lockCart(tx, userId);
    const [updated] = await tx
      .update(carts)
      .set({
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

export { buildCartView, loadLines, loadRestaurant, tightenLimits };
export type { Line };
