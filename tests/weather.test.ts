import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearWeatherCache, fetchCityWeather, isRainy, weatherSuggestion } from "@/lib/domain/weather";
import { systemPrompt } from "@/lib/genie/agent";

const okFetch = (current: unknown) =>
  vi.fn(async () => new Response(JSON.stringify({ current }), { status: 200 })) as unknown as typeof fetch;

describe("weatherSuggestion (pure rules)", () => {
  it("rain -> hot comfort food", () => {
    const hint = weatherSuggestion({ tempC: 26, rainMm: 1.4, code: 61 }, "Mumbai");
    expect(hint?.summary).toBe("it's raining in Mumbai (26°C)");
    expect(hint?.ideas).toMatch(/pav bhaji/);
  });
  it("a thunderstorm code counts as rain even with 0 mm so far", () => {
    expect(isRainy({ tempC: 28, rainMm: 0, code: 95 })).toBe(true);
  });
  it("hot (33°C or more) -> light and cool", () => {
    expect(weatherSuggestion({ tempC: 38.4, rainMm: 0, code: 0 }, "Delhi")?.summary).toBe("it's hot in Delhi (38°C)");
  });
  it("cold (18°C or less) -> warm and hearty", () => {
    expect(weatherSuggestion({ tempC: 9, rainMm: 0, code: 2 }, "Delhi")?.ideas).toMatch(/dal makhani/);
  });
  it("pleasant weather or no data -> no hint", () => {
    expect(weatherSuggestion({ tempC: 25, rainMm: 0, code: 1 }, "Pune")).toBeNull();
    expect(weatherSuggestion(null, "Pune")).toBeNull();
  });
});

describe("fetchCityWeather (fake fetch, never the real API)", () => {
  beforeEach(() => {
    process.env.GENIE_WEATHER = "on";
    clearWeatherCache();
  });
  afterEach(() => {
    process.env.GENIE_WEATHER = "off";
  });

  it("reads Open-Meteo's current block and sends only the city centre", async () => {
    const f = okFetch({ time: "2026-12-21T22:00", temperature_2m: 24.1, precipitation: 0.6, weather_code: 63 });
    expect(await fetchCityWeather("Mumbai", f)).toEqual({ tempC: 24.1, rainMm: 0.6, code: 63 });
    const url = String((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(url).toContain("latitude=19.059&longitude=72.8782");
    expect(url).toContain("current=temperature_2m,precipitation,weather_code");
  });

  it("caches a city for 30 minutes", async () => {
    const f = okFetch({ temperature_2m: 30, precipitation: 0, weather_code: 0 });
    await fetchCityWeather("Pune", f, 0);
    await fetchCityWeather("Pune", f, 29 * 60_000);
    expect(f).toHaveBeenCalledTimes(1);
    await fetchCityWeather("Pune", f, 31 * 60_000);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("returns null (no hint) on an error, a bad answer, a network failure or an unknown city", async () => {
    const http500 = vi.fn(async () => new Response("oops", { status: 500 })) as unknown as typeof fetch;
    const throws = vi.fn(async () => {
      throw new Error("timeout");
    }) as unknown as typeof fetch;
    expect(await fetchCityWeather("Delhi", http500)).toBeNull();
    clearWeatherCache();
    expect(await fetchCityWeather("Delhi", okFetch({ temperature_2m: "warm" }))).toBeNull();
    clearWeatherCache();
    expect(await fetchCityWeather("Delhi", throws)).toBeNull();
    expect(await fetchCityWeather("Atlantis", okFetch({ temperature_2m: 20 }))).toBeNull();
  });

  it("tries again 2 minutes after a failure, not 30", async () => {
    const down = vi.fn(async () => new Response("oops", { status: 503 })) as unknown as typeof fetch;
    expect(await fetchCityWeather("Pune", down, 0)).toBeNull();
    const up = okFetch({ temperature_2m: 30, precipitation: 0, weather_code: 0 });
    expect(await fetchCityWeather("Pune", up, 60_000)).toBeNull();
    expect((await fetchCityWeather("Pune", up, 121_000))?.tempC).toBe(30);
  });

  it("can be switched off with GENIE_WEATHER=off", async () => {
    process.env.GENIE_WEATHER = "off";
    const f = okFetch({ temperature_2m: 20 });
    expect(await fetchCityWeather("Delhi", f)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
});

describe("weather in Genie's prompt", () => {
  const profile = { name: "Asha", city: "Mumbai", diet: "veg", allergens: [], defaultBudget: null };
  const evening = new Date(Date.UTC(2026, 11, 21, 15, 0)); // 8:30 PM IST, dinner

  it("uses the weather in the no-food suggestion when there is a hint", () => {
    const hint = weatherSuggestion({ tempC: 26, rainMm: 2, code: 61 }, "Mumbai");
    const prompt = systemPrompt(profile, evening, hint);
    expect(systemPrompt(profile, evening, hint, { max_total: 150, max_eta_minutes: null })).toContain("Limits the user set for this order: total at most ₹150.");
    expect(prompt).toContain("a dinner suggestion that fits the weather (it's raining in Mumbai (26°C)");
  });

  it("falls back to the time-of-day suggestion without weather", () => {
    const prompt = systemPrompt(profile, evening);
    expect(prompt).toContain("a dinner suggestion (North Indian");
    expect(prompt).not.toContain("weather");
  });
});
