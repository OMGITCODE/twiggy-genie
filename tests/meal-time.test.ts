import { describe, expect, it } from "vitest";
import { mealTime } from "@/lib/genie/agent";

// Times are given in UTC; India is UTC+5:30.
const ist = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 21, h, m) - 5.5 * 3600_000);

describe("time-of-day suggestions (India time)", () => {
  it.each([
    [8, "breakfast"],
    [13, "lunch"],
    [17, "evening snack"],
    [21, "dinner"],
    [1, "late-night"],
    [23, "late-night"],
  ])("%i:00 IST is %s", (h, meal) => {
    expect(mealTime(ist(h)).meal).toBe(meal);
  });
});
