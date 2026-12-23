import { beforeEach, describe, expect, it } from "vitest";
import { GENIE_MODEL, modelOrder } from "@/lib/genie/agent";
import { availableModels, clearModelHealth, markFailed, msToQuotaReset, restMs } from "@/lib/genie/model-health";

const now = Date.UTC(2026, 11, 23, 7, 30); // 1:00 PM IST, 30 minutes before the reset
const daily = { statusCode: 429, responseBody: '{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier","retryDelay":"12s"}' };
const perMinute = { statusCode: 429, responseBody: '{"quotaId":"GenerateRequestsPerMinutePerProjectPerModel-FreeTier","retryDelay": "12s"}' };
beforeEach(clearModelHealth);

describe("skipping models that can't answer", () => {
  it("the daily quota resets at midnight in California", () => {
    expect(msToQuotaReset(now)).toBe(30 * 60_000);
  });
  it("a used-up daily quota is not tried again until the reset", () => {
    markFailed("a", daily, now);
    expect(availableModels(["a", "b"], now + 29 * 60_000)).toEqual(["b"]);
    expect(availableModels(["a", "b"], now + 30 * 60_000)).toEqual(["a", "b"]);
  });
  it("a per-minute limit rests only as long as Google asks, a slow or failing model 2 minutes", () => {
    expect(restMs(perMinute, now)).toBe(12_000);
    expect(restMs({ statusCode: 429 }, now)).toBe(60_000);
    expect(restMs({ statusCode: 503 }, now)).toBe(120_000);
    expect(restMs({ statusCode: 504 }, now)).toBe(120_000);
  });
  it("our own bad request doesn't rest a model, and with all models resting everything is tried", () => {
    markFailed("a", { statusCode: 400 }, now);
    expect(availableModels(["a", "b"], now)).toEqual(["a", "b"]);
    markFailed("a", daily, now);
    markFailed("b", perMinute, now);
    expect(availableModels(["a", "b"], now)).toEqual(["a", "b"]);
  });
  it("a benchmark can only reorder our own models", () => {
    const all = modelOrder();
    expect(all[0]).toBe(GENIE_MODEL);
    expect(modelOrder(all[1])).toEqual([all[1], all[0], ...all.slice(2)]);
    expect(modelOrder("some-expensive-model")).toEqual(all);
  });
});
