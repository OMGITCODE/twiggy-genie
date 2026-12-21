import { describe, expect, it } from "vitest";
import { checkDishForUser, dietAllows, mergeAllergens, normalizeAllergens } from "@/lib/domain/diet";

const dish = (vegType: "veg" | "egg" | "nonveg", jainFriendly = false, allergens: string[] = []) => ({ vegType, jainFriendly, allergens });

describe("dietAllows", () => {
  it("veg allows only veg (a brownie with egg is NOT veg)", () => {
    expect(dietAllows("veg", dish("veg"))).toBe(true);
    expect(dietAllows("veg", dish("egg"))).toBe(false);
    expect(dietAllows("veg", dish("nonveg"))).toBe(false);
  });
  it("jain needs veg AND jain_friendly", () => {
    expect(dietAllows("jain", dish("veg", true))).toBe(true);
    expect(dietAllows("jain", dish("veg", false))).toBe(false);
  });
  it("eggetarian allows veg and egg, not meat", () => {
    expect(dietAllows("eggetarian", dish("egg"))).toBe(true);
    expect(dietAllows("eggetarian", dish("nonveg"))).toBe(false);
  });
  it("nonveg allows everything", () => {
    expect(dietAllows("nonveg", dish("nonveg"))).toBe(true);
  });
});

describe("checkDishForUser", () => {
  it("allergy wins over diet: egg allergy blocks egg fried rice for a non-veg user", () => {
    const r = checkDishForUser(dish("egg", false, ["egg", "soy"]), { diet: "nonveg", allergens: ["egg"] });
    expect(r).toEqual({ ok: false, code: "ALLERGEN_CONFLICT", conflictingAllergens: ["egg"] });
  });
  it("reports a diet conflict when there is no allergy problem", () => {
    const r = checkDishForUser(dish("nonveg"), { diet: "veg", allergens: [] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("DIET_CONFLICT");
  });
  it("jain-friendly Rava Upma still has gluten", () => {
    const r = checkDishForUser(dish("veg", true, ["gluten", "tree_nut"]), { diet: "jain", allergens: ["gluten"] });
    expect(r.ok).toBe(false);
  });
});

describe("normalizeAllergens", () => {
  it("maps everyday words to dataset names", () => {
    expect(normalizeAllergens(["Peanuts", "milk", "Prawns", "tree nuts"]).allergens).toEqual(["dairy", "peanut", "tree_nut", "shellfish"]);
  });
  it('"nuts" blocks both peanut and tree_nut', () => {
    expect(normalizeAllergens(["nuts"]).allergens).toEqual(["peanut", "tree_nut"]);
  });
  it("reports unknown words instead of silently dropping them", () => {
    expect(normalizeAllergens(["sesame"]).unknown).toEqual(["sesame"]);
  });
});

describe("mergeAllergens", () => {
  it("can only add restrictions, never remove profile ones", () => {
    expect(mergeAllergens(["peanut"], [])).toEqual(["peanut"]);
    expect(mergeAllergens(["peanut"], ["dairy"])).toEqual(["dairy", "peanut"]);
  });
});
