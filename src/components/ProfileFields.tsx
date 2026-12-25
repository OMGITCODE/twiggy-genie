"use client";

import { FoodMark, Icon } from "./icons";

export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"];
export const DIETS = [
  ["veg", "Vegetarian"],
  ["jain", "Jain"],
  ["eggetarian", "Eggetarian"],
  ["nonveg", "Non-vegetarian"],
] as const;

export type ProfileForm = { city: string; address: string; diet: string; allergens: string[]; budget: string };

/** The mark of the food that each diet allows at most: Jain food is vegetarian too. */
const DIET_MARK: Record<string, string> = { veg: "veg", jain: "veg", eggetarian: "egg", nonveg: "nonveg" };

type FieldsProps = { value: ProfileForm; onChange: (v: ProfileForm) => void };

/** Diet, allergies and usual budget. Used on the sign-up and profile pages. */
export function FoodFields({ value, onChange }: FieldsProps) {
  const set = (patch: Partial<ProfileForm>) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-5">
      <fieldset>
        <legend className="font-semibold">Diet</legend>
        <div className="mt-1.5 grid grid-cols-[auto_auto] gap-2">
          {DIETS.map(([v, label]) => (
            <label key={v} className="choice">
              <input type="radio" name="diet" className="sr-only" checked={value.diet === v} onChange={() => set({ diet: v })} />
              <span aria-hidden="true"><FoodMark type={DIET_MARK[v]} /></span> {label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="font-semibold">Allergies</legend>
        <p className="text-sm text-muted">Genie blocks dishes tagged with your selected allergens. The tags come from the menu data, so with a serious allergy also ask the restaurant.</p>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {ALLERGENS.map((a) => (
            <label key={a} className="choice">
              <input type="checkbox" className="sr-only" checked={value.allergens.includes(a)}
                onChange={(e) => set({ allergens: e.target.checked ? [...value.allergens, a] : value.allergens.filter((x) => x !== a) })} />
              {value.allergens.includes(a) && <Icon name="cross" />}
              {a.replace("_", " ")}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block font-semibold">
        Usual budget per order (optional)
        <span className="relative block">
          <span className="absolute top-0 left-3 flex h-full items-center font-normal text-muted">₹</span>
          <input className="field pl-7" inputMode="numeric" value={value.budget} onChange={(e) => set({ budget: e.target.value.replace(/\D/g, "") })} />
        </span>
        <span className="text-sm font-normal text-muted">Going over it shows a warning before you confirm.</span>
      </label>
    </div>
  );
}

/** Where the food goes. Used on the sign-up and profile pages. */
export function DeliveryFields({ value, onChange }: FieldsProps) {
  const set = (patch: Partial<ProfileForm>) => onChange({ ...value, ...patch });
  return (
    <div>
      <div className="grid gap-5 sm:grid-cols-[9.5rem_1fr] sm:gap-3">
        <label className="block font-semibold">
          City
          <select className="field" value={value.city} onChange={(e) => set({ city: e.target.value })}>
            {CITIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label className="block font-semibold">
          Address
          <input className="field" value={value.address} placeholder="Flat, street, area" onChange={(e) => set({ address: e.target.value })} />
        </label>
      </div>
      <p className="mt-1.5 text-sm text-muted">Delivery times are estimated from your city centre.</p>
    </div>
  );
}

export function toProfilePayload(p: ProfileForm) {
  return { city: p.city, address: p.address || undefined, diet: p.diet, allergens: p.allergens, budget: p.budget ? Number(p.budget) : null };
}
