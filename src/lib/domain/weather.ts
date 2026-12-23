/**
 * Weather-aware suggestions (a bonus feature).
 *
 * When the user doesn't name any food, Genie suggests something for the time of
 * day. With this file it can also say "it's raining in Mumbai, how about pav
 * bhaji?". Weather never changes what the tools allow: it only changes the
 * suggestion in Genie's one clarifying question.
 *
 * Data: Open-Meteo (free, no API key). We send only the CITY centre, never the
 * user's own address, and we give up after 1.5 s so a slow weather API can
 * never slow down an order. Any failure simply means "no weather hint".
 */
import { CITY_CENTRES } from "./eta";

export type Weather = { tempC: number; rainMm: number; code: number };
export type WeatherHint = { summary: string; ideas: string };

const TIMEOUT_MS = 1500;
const CACHE_MS = 30 * 60 * 1000; // weather doesn't change much in 30 minutes
const FAILURE_CACHE_MS = 2 * 60 * 1000; // a failed call is tried again soon
const cache = new Map<string, { at: number; weather: Weather | null }>();

/** WMO weather codes: 51-67 drizzle/rain, 80-82 rain showers, 95-99 thunderstorm. */
export function isRainy(w: Weather): boolean {
  return w.rainMm >= 0.2 || (w.code >= 51 && w.code <= 67) || (w.code >= 80 && w.code <= 82) || w.code >= 95;
}

/**
 * Pure rule: weather -> a short suggestion. Ideas use only cuisines and dishes
 * that exist in the Twiggy dataset. Returns null for ordinary weather.
 */
export function weatherSuggestion(w: Weather | null, city: string): WeatherHint | null {
  if (!w) return null;
  const temp = Math.round(w.tempC);
  if (isRainy(w)) {
    return { summary: `it's raining in ${city} (${temp}°C)`, ideas: "hot comfort food: Street Food like pav bhaji, Chinese noodles, or a warm biryani" };
  }
  if (w.tempC >= 33) {
    return { summary: `it's hot in ${city} (${temp}°C)`, ideas: "something light and cool: Desserts, salads from Healthy, or South Indian lemon rice" };
  }
  if (w.tempC <= 18) {
    return { summary: `it's cold in ${city} (${temp}°C)`, ideas: "something warm and hearty: North Indian dal makhani or a biryani" };
  }
  return null;
}

/** Current weather at the city centre, or null if the city is unknown or the API fails or is slow. */
export async function fetchCityWeather(city: string, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<Weather | null> {
  if (process.env.GENIE_WEATHER === "off") return null;
  const centre = CITY_CENTRES[city];
  if (!centre) return null;

  const hit = cache.get(city);
  if (hit && now - hit.at < (hit.weather ? CACHE_MS : FAILURE_CACHE_MS)) return hit.weather;

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${centre.lat}&longitude=${centre.lng}` +
    `&current=temperature_2m,precipitation,weather_code&timezone=Asia%2FKolkata`;
  let weather: Weather | null = null;
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok) {
      const body = (await res.json()) as { current?: { temperature_2m?: unknown; precipitation?: unknown; weather_code?: unknown } };
      const c = body.current;
      if (c && typeof c.temperature_2m === "number") {
        weather = {
          tempC: c.temperature_2m,
          rainMm: typeof c.precipitation === "number" ? c.precipitation : 0,
          code: typeof c.weather_code === "number" ? c.weather_code : 0,
        };
      }
    }
  } catch {
    weather = null; // timeout, network error, bad JSON: just no hint
  }
  cache.set(city, { at: now, weather });
  return weather;
}

/** Only for tests. */
export function clearWeatherCache() {
  cache.clear();
}
