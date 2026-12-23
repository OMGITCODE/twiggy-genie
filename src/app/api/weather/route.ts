/**
 * The weather Genie sees for a city, so the live integration can be checked (and demoed):
 *   GET /api/weather?city=Mumbai
 * Only our delivery cities work, and only the city centre is sent to Open-Meteo.
 */
import { canonicalCity, CITIES } from "@/lib/domain/eta";
import { fetchCityWeather, weatherSuggestion } from "@/lib/domain/weather";
import { json } from "@/lib/http";

export async function GET(req: Request) {
  const city = canonicalCity(new URL(req.url).searchParams.get("city") ?? "Bengaluru");
  if (!city) return json({ error: { code: "VALIDATION_ERROR", message: `Unknown city. Try: ${CITIES.join(", ")}.` } }, 400);
  const weather = await fetchCityWeather(city);
  return json({
    city,
    source: "open-meteo.com",
    available: weather !== null, // false = slow, down or switched off; Genie then uses the time of day
    weather: weather && { temperature_c: weather.tempC, rain_mm: weather.rainMm, weather_code: weather.code },
    genie_hint: weatherSuggestion(weather, city), // null in ordinary weather
  });
}
