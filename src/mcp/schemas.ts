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
