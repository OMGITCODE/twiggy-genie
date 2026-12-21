/**
 * Delivery ETA = longest prep time in the order + travel time.
 * Travel time = straight-line (haversine) distance / 20 km/h, rounded up.
 *
 * Example: 18 min prep + 3 km travel (9 min) = 27 min.
 * Dishes are cooked in parallel, which is why we take the longest prep time
 * instead of adding them up.
 */

export const TRAVEL_SPEED_KMPH = 20;

/** Used as the delivery location when a profile only has a city (for example eval users). */
export const CITY_CENTRES: Record<string, { lat: number; lng: number }> = {
  // Average of the 20 restaurant locations in each city in the dataset.
  Bengaluru: { lat: 12.968, lng: 77.5871 },
  Chennai: { lat: 13.0689, lng: 80.2747 },
  Delhi: { lat: 28.6225, lng: 77.2146 },
  Hyderabad: { lat: 17.3892, lng: 78.4804 },
  Mumbai: { lat: 19.059, lng: 72.8782 },
  Pune: { lat: 18.5116, lng: 73.8745 },
};

export const CITIES = Object.keys(CITY_CENTRES);

/** Case-insensitive city lookup, also accepting a few common alternative names. */
export function canonicalCity(input: string): string | null {
  const key = input.trim().toLowerCase();
  const aliases: Record<string, string> = { bangalore: "Bengaluru", "new delhi": "Delhi", bombay: "Mumbai", madras: "Chennai" };
  if (aliases[key]) return aliases[key];
  return CITIES.find((c) => c.toLowerCase() === key) ?? null;
}

type Point = { lat: number; lng: number };

export function haversineKm(a: Point, b: Point): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function travelMinutes(from: Point, to: Point): number {
  return Math.ceil((haversineKm(from, to) / TRAVEL_SPEED_KMPH) * 60);
}

/** ETA for a set of dishes from one restaurant. */
export function etaMinutes(prepMinutes: readonly number[], restaurant: Point, user: Point): number {
  const prep = prepMinutes.length ? Math.max(...prepMinutes) : 0;
  return prep + travelMinutes(restaurant, user);
}
