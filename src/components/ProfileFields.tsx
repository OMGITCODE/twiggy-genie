"use client";

export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"];
export const DIETS = [
  ["veg", "Vegetarian"],
  ["jain", "Jain"],
  ["eggetarian", "Eggetarian"],
  ["nonveg", "Non-vegetarian"],
] as const;

export type ProfileForm = { city: string; address: string; diet: string; allergens: string[]; budget: string };

/** The profile fields shared by the sign-up and profile pages. */
export function ProfileFields({ value, onChange }: { value: ProfileForm; onChange: (v: ProfileForm) => void }) {
  const set = (patch: Partial<ProfileForm>) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-3">
      <label className="block">
        <span className="text-sm font-medium">City</span>
        <select className="mt-1 w-full rounded border p-2" value={value.city} onChange={(e) => set({ city: e.target.value })}>
          {CITIES.map((c) => <option key={c}>{c}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="text-sm font-medium">Address</span>
        <input className="mt-1 w-full rounded border p-2" value={value.address} placeholder="Flat, street, area"
          onChange={(e) => set({ address: e.target.value })} />
        <span className="text-xs text-neutral-500">Delivery times are estimated from your city centre.</span>
      </label>
      <fieldset>
        <legend className="text-sm font-medium">Diet</legend>
        <div className="mt-1 flex flex-wrap gap-3">
          {DIETS.map(([v, label]) => (
            <label key={v} className="flex items-center gap-1 text-sm">
              <input type="radio" name="diet" checked={value.diet === v} onChange={() => set({ diet: v })} /> {label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-medium">Allergies</legend>
        <div className="mt-1 flex flex-wrap gap-3">
          {ALLERGENS.map((a) => (
            <label key={a} className="flex items-center gap-1 text-sm">
              <input type="checkbox" checked={value.allergens.includes(a)}
                onChange={(e) => set({ allergens: e.target.checked ? [...value.allergens, a] : value.allergens.filter((x) => x !== a) })} />
              {a.replace("_", " ")}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block">
        <span className="text-sm font-medium">Usual budget per order (₹, optional)</span>
        <input className="mt-1 w-full rounded border p-2" inputMode="numeric" value={value.budget}
          onChange={(e) => set({ budget: e.target.value.replace(/\D/g, "") })} />
        <span className="text-xs text-neutral-500">Going over it shows a warning before you confirm.</span>
      </label>
    </div>
  );
}

export function toProfilePayload(p: ProfileForm) {
  return { city: p.city, address: p.address || undefined, diet: p.diet, allergens: p.allergens, budget: p.budget ? Number(p.budget) : null };
}
