import { beforeEach, describe, expect, it } from "vitest";
import { GENIE_MODEL, firstAnswer, modelOrder, type ModelUse } from "@/lib/genie/agent";
import { availableModels, clearModelHealth, markFailed, markWorking, msToQuotaReset, msUntilAvailable, restMs } from "@/lib/genie/model-health";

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
  it("our own bad request doesn't rest a model", () => {
    markFailed("a", { statusCode: 400 }, now);
    expect(availableModels(["a", "b"], now)).toEqual(["a", "b"]);
  });
  it("with every model out of quota, only the one that is back first is asked", () => {
    markFailed("a", daily, now);
    markFailed("b", perMinute, now);
    markFailed("c", daily, now);
    expect(availableModels(["a", "b", "c"], now)).toEqual(["b"]);
    expect(msUntilAvailable(["a", "b", "c"], now)).toBe(12_000);
  });
  it("a slow or failing model goes to the back of the queue instead of being left out", () => {
    markFailed("a", { statusCode: 504 }, now);
    expect(availableModels(["a", "b", "c"], now)).toEqual(["b", "c", "a"]);
    markFailed("b", daily, now); // out of quota: left out
    expect(availableModels(["a", "b", "c"], now)).toEqual(["c", "a"]);
    expect(availableModels(["a", "b", "c"], now + 120_000)).toEqual(["a", "c"]); // 2 minutes later "a" is first again
  });
  it("a model that answers is healthy again", () => {
    markFailed("a", { statusCode: 503 }, now);
    markWorking("a");
    expect(availableModels(["a", "b"], now)).toEqual(["a", "b"]);
  });
  it("a benchmark can only reorder our own models", () => {
    const all = modelOrder();
    expect(all[0]).toBe(GENIE_MODEL);
    expect(modelOrder(all[1])).toEqual([all[1], all[0], ...all.slice(2)]);
    expect(modelOrder("some-expensive-model")).toEqual(all);
  });
});

describe("when every model is busy", () => {
  const busy = (retry: string) => Object.assign(new Error("quota"), { statusCode: 429, responseBody: `{"retryDelay":"${retry}"}` });
  const down = () => Object.assign(new Error("down"), { statusCode: 503 });
  /** Fails each model `failures` times, then answers. */
  const run = async (failures: number, error: () => Error) => {
    const used: ModelUse = { id: "", skipped: [] };
    const waits: number[] = [];
    let calls = 0;
    const answer = firstAnswer(["a", "b"], async (id) => { if (calls++ < failures) throw error(); return id; }, used, async (ms) => { waits.push(ms); clearModelHealth(); });
    return { answer: await answer.catch((e: Error) => e.message), waits, used };
  };
  it("waits for a short per-minute limit and then answers", async () => {
    const r = await run(2, () => busy("8s"));
    expect(r.answer).toBe("a");
    expect(r.waits).toHaveLength(1);
    expect(r.waits[0]).toBeLessThanOrEqual(8_250);
  });
  it("gives up after two waits", async () => {
    const r = await run(99, () => busy("8s"));
    expect(r.answer).toMatch(/every model failed/);
    expect(r.waits).toHaveLength(2);
  });
  it("doesn't wait for a long limit, an outage or a bad request", async () => {
    expect((await run(99, () => busy("50s"))).waits).toEqual([]);
    expect((await run(99, down)).waits).toEqual([]);
    const bad = await run(99, () => Object.assign(new Error("bad request"), { statusCode: 400 }));
    expect(bad).toMatchObject({ answer: "bad request", waits: [] });
  });
  // Found after the 23 Dec run: one slow answer from "a" left all the work to "b", and once "b"
  // was rate limited Genie said "busy" without asking "a" again.
  it("asks a model that was slow a moment ago before saying busy", async () => {
    markFailed("a", { statusCode: 504 });
    const asked: string[] = [];
    const used: ModelUse = { id: "", skipped: [] };
    const answer = await firstAnswer(["a", "b"], async (id) => { asked.push(id); if (id === "b") throw busy("45s"); return id; }, used);
    expect({ answer, asked, used }).toEqual({ answer: "a", asked: ["b", "a"], used: { id: "a", skipped: ["b 429"] } });
    expect(availableModels(["a", "b"])).toEqual(["a"]); // "a" is healthy again, "b" waits for Google's 45s
  });
});
