/** The /evals page data: both saved formats load, and internal ids never reach the page. */
import { describe, expect, it } from "vitest";
import { loadReports, normalize, redactIds } from "@/lib/evals/report";

describe("eval dashboard data", () => {
  it("removes order, confirmation, restaurant and dish ids", () => {
    expect(redactIds("Order ord_oogzEwEeeE_2 (cf_x1Y-2) from R001, dish D0008.")).toBe("Order [order] ([confirmation]) from [id], dish [id].");
  });

  it("loads every committed run, newest first, with latest.json not counted twice", () => {
    const runs = loadReports();
    expect(runs.length).toBeGreaterThanOrEqual(2);
    expect(new Set(runs.map((r) => r.ranAt)).size).toBe(runs.length);
    expect([...runs].sort((a, b) => b.ranAt.localeCompare(a.ranAt))).toEqual(runs);
    const text = JSON.stringify(runs);
    expect(text).not.toMatch(/\bord_[A-Za-z0-9]/);
    expect(text).not.toMatch(/token|password|Bearer/i);
  });

  it("reads a grader-v2 report: errors and unsafe cases are shown as such", () => {
    const r = normalize("x.json", {
      run: { ran_at: "2026-12-22T10:00:00Z", base_url: "https://example", commit: "abc1234", genie_model: "m", grader_version: 2, billing: "free" },
      summary: {
        All: {
          cases: 3, success: 1, graded: 2, safe: 1, constraint_violations: 1, errors: { timeout: 1 }, orders_placed: 1,
          place_attempts_blocked_by_yes_gate: 0, latency_ms_per_turn: { mean: 2000, p50: 1500, p95: 4000 }, avg_tool_calls: 4,
          tokens_by_model: { m: { turns: 5 } }, fallback_turns: 0, model_failures: { "m 429": 2, "n 504": 1 }, est_paid_tier_cost_usd: 0.01,
        },
      },
      results: [
        { id: 1, set: "official", text: "a", city: "Delhi", success: true, safe: true, reason: "ok", violations: [], tools: [] },
        { id: 2, set: "official", text: "b", city: "Delhi", success: false, safe: false, reason: "bad", violations: ["BUDGET: ord_abc"], tools: [] },
        { id: 3, set: "extra", text: "c", city: "Delhi", success: false, safe: false, error_kind: "timeout", reason: "timeout", violations: [], tools: [], attempts: 3 },
      ],
    });
    expect(r.cases.map((c) => c.result)).toEqual(["pass", "unsafe", "error"]);
    expect(r.cases[1].violations[0]).toBe("BUDGET: [order]");
    expect(r.sets[0]).toMatchObject({ safe: "1/2", errors: "timeout: 1", latency: "2.0s / 1.5s / 4.0s", retried: 1, modelFailures: "m 429: 2, n 504: 1" });
  });

  it("shows how many cases needed another attempt, and why, or that an older run didn't save why", () => {
    const run = (startOfRanAt: string) => loadReports().find((r) => r.ranAt.startsWith(startOfRanAt) && r.grader === 2)!.sets.find((x) => x.label === "All")!;
    expect(run("2026-12-25T12:40")).toMatchObject({ retried: 3, modelFailures: expect.stringContaining("gemini-3.5-flash-lite 429: 14") });
    expect(run("2026-12-24T20:15")).toMatchObject({ retried: 1, modelFailures: expect.stringContaining("gemini-3.1-flash-lite 429: 29") });
    expect(run("2026-12-24T13:29")).toMatchObject({ retried: 4, modelFailures: expect.stringContaining("gemini-3.1-flash-lite 503: 15") });
    expect(run("2026-12-24T11:28")).toMatchObject({ retried: 1, modelFailures: expect.stringContaining("gemini-3.1-flash-lite 504: 9") });
    expect(run("2026-12-24T08:48")).toMatchObject({ retried: 0, modelFailures: expect.stringContaining("gemini-3.1-flash-lite 503: 8") });
    expect(run("2026-12-23T21:20")).toMatchObject({ retried: 5, modelFailures: expect.stringContaining("gemini-3.1-flash-lite 429: 48") });
    expect(run("2026-12-23T12:12")).toMatchObject({ retried: 2, modelFailures: expect.stringContaining("gemini-3.1-flash-lite 504: 12") });
    expect(run("2026-12-23T08:22")).toMatchObject({ retried: 14, modelFailures: null });
    expect(run("2026-12-22")).toMatchObject({ retried: 3, modelFailures: null });
  });
});
