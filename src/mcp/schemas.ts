/** Output schemas shared by the MCP tools (typed outputs are part of the scoring). */
import { z } from "zod";

export const dishSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  price: z.number().describe("Rupees"),
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  prep_minutes: z.number(),
  eta_minutes: z.number().describe("Delivery estimate if ordered alone: prep time + travel"),
  rating: z.number(),
});

export const blockedMatchSchema = z.object({
  name: z.string(),
  restaurant: z.string(),
  reason: z.enum(["ALLERGEN_CONFLICT", "DIET_CONFLICT"]),
  conflicting_allergens: z.array(z.string()).optional(),
  orderable: z.literal(false),
});

export const appliedRulesSchema = z.object({
  diet: z.string(),
  blocked_allergens: z.array(z.string()),
  max_dish_price: z.number().nullable(),
  max_eta_minutes: z.number().nullable(),
  only_open_restaurants: z.boolean(),
});

export const cartSchema = {
  replayed: z.boolean().optional().describe("true when this request_id was already applied, so nothing changed this time"),
  cart_version: z.number().describe("Goes up on every change; pass it as expected_cart_version to avoid stale edits"),
  restaurant: z.object({ restaurant_id: z.string(), name: z.string(), is_open: z.boolean() }).nullable(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      unit_price: z.number(),
      quantity: z.number(),
      line_total: z.number(),
      spice_level: z.number(),
      allergens: z.array(z.string()),
    }),
  ),
  total: z.number(),
  eta_minutes: z.number().nullable(),
  active_limits: z.object({
    diet: z.string(),
    blocked_allergens: z.array(z.string()),
    max_total: z.number().nullable(),
    max_item_price: z.number().nullable(),
    max_eta_minutes: z.number().nullable(),
    default_budget: z.number().nullable(),
  }),
  can_checkout: z.boolean(),
  warnings: z.array(z.string()),
};

export const previewSchema = {
  active_limits: cartSchema.active_limits,
  confirmation_id: z.string(),
  expires_at: z.string(),
  cart_version: z.number(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  items: z.array(z.object({ dish_id: z.string(), name: z.string(), unit_price: z.number(), quantity: z.number() })),
  total: z.number(),
  eta_minutes: z.number(),
  delivery_address: z.string(),
  over_default_budget: z.boolean(),
  requires_second_confirmation: z.boolean(),
  warnings: z.array(z.string()),
  message_for_user: z.string(),
  next_step: z.string(),
};

export const orderSchema = {
  order_id: z.string(),
  status: z.enum(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]),
  restaurant_id: z.string(),
  items: z.array(z.object({ dish_id: z.string(), name: z.string(), unit_price: z.number(), quantity: z.number() })),
  total: z.number(),
  delivery_address: z.string(),
  placed_at: z.string(),
  eta_minutes: z.number(),
  minutes_remaining: z.number(),
  timeline: z.array(z.object({ status: z.string(), at: z.string(), reached: z.boolean() })),
  cancelled_at: z.string().nullable(),
  can_cancel: z.boolean(),
  message: z.string().optional(),
};

const availability = {
  orderable_now: z.boolean().describe("Checked against the user's CURRENT diet, allergies and open restaurants"),
  reason: z.string().nullable().describe("Why it can't be ordered now, if it can't"),
};

export const pastOrdersSchema = {
  orders: z.array(
    z.object({
      order_id: z.string(),
      placed_at: z.string(),
      status: z.string(),
      restaurant_id: z.string(),
      restaurant_name: z.string(),
      total: z.number(),
      items: z.array(z.object({ dish_id: z.string(), name: z.string(), quantity: z.number(), unit_price: z.number(), ...availability })),
    }),
  ),
  favourites: z.array(z.object({ dish_id: z.string(), name: z.string(), times_ordered: z.number(), ...availability })),
  message: z.string().optional(),
};
