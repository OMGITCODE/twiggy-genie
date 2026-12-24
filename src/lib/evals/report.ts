/**
 * Reads the saved eval reports in evals/results/ for the /evals page.
 * Two formats exist: grader v1 (the first runs, kept unchanged) and grader v2
 * (`npm run eval` today). Both are turned into one shape here, and internal ids
 * are removed from anything shown.
 */
import { qualityOfRun } from "./chat-quality";
import { describeViolation } from "./violations";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export type CaseRow = {
  id: number;
  set: string;
  text: string;
  city: string;
  result: "pass" | "fail" | "unsafe" | "error";
  reason: string;
  violations: string[];
  tools: string[];
  turns: { user: string; assistant: string }[];
};
export type SetSummary = {
  label: string;
  cases: number;
  success: number;
  safe: string; // "9/10" (graded cases with no violation)
  violations: number;
  errors: string;
  ordersPlaced: number;
  blockedByYesCheck: number;
  latency: string;
  avgToolCalls: number;
  models: string; // "model: turns, ..."
  fallbackTurns: number | null;
  retried: number | null; // cases that needed another attempt
  modelFailures: string | null; // "model status: attempts, ...", null when the run didn't save them
  estCostUsd: number | null;
  /** How the chats went, counted from the saved chats and never part of the score. */
  repeatedQuestions: number;
  casesWithRepeats: number;
  leftOpen: number;
};
export type RunReport = {
  file: string;
  ranAt: string;
  grader: number;
  baseUrl: string;
  commit: string;
  model: string;
  billing: string;
  sets: SetSummary[];
  cases: CaseRow[];
};

/** Order, confirmation, challenge, restaurant and dish ids are internal: hide them. */
export function redactIds(text: string): string {
  return text
    .replace(/\bord_[A-Za-z0-9_-]+/g, "[order]")
    .replace(/\b(cf|ch|chal|conf)_[A-Za-z0-9_-]+/g, "[confirmation]")
    .replace(/\b[RD]\d{3,4}\b/g, "[id]");
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

type V1 = {
  summary: {
    ran_at: string;
    base_url: string;
    intents: number;
    task_success_pct: number;
    constraint_violations: number;
    orders_placed: number;
    place_attempts_blocked_by_yes_gate: number;
    latency_ms_per_turn: { p50: number; p95: number };
    avg_tool_calls: number;
    model_turns?: Record<string, number>;
    cost_usd?: { total: number };
  };
  results: {
    id: number;
    text: string;
    city: string;
    success: boolean;
    reason: string;
    violations: string[];
    tools: string[];
    transcript: { user: string; assistant: string; tools: string[] }[];
  }[];
};
type V2Summary = {
  cases: number;
  success: number;
  graded: number;
  safe: number;
  constraint_violations: number;
  errors: Record<string, number>;
  orders_placed: number;
  place_attempts_blocked_by_yes_gate: number;
  latency_ms_per_turn: { mean?: number; p50: number; p95: number };
  avg_tool_calls: number;
  tokens_by_model: Record<string, { turns: number }>;
  fallback_turns?: number;
  model_failures?: Record<string, number>; // older runs do not have it
  est_paid_tier_cost_usd: number;
};
type V2 = {
  run: { ran_at: string; base_url: string; commit: string; genie_model: string; grader_version: number; billing: string };
  summary: Record<string, V2Summary>;
  results: {
    id: number;
    set: string;
    text: string;
    city: string;
    success: boolean;
    safe: boolean;
    error_kind?: string;
    reason: string;
    violations: string[];
    tools: string[];
    attempts?: number;
    transcript?: { user: string; assistant: string; tools: string[] }[];
  }[];
};

/** The older runs didn't count this, but their chats are saved, so every run can be compared. */
function chatNumbers(cases: Parameters<typeof qualityOfRun>[0]) {
  const q = qualityOfRun(cases);
  return { repeatedQuestions: q.repeated_questions, casesWithRepeats: q.cases_with_repeats.length, leftOpen: q.left_open.length };
}

const counts = (n: Record<string, number>) => Object.entries(n).map(([k, v]) => `${k}: ${v}`).join(", ");

const casesOf = (r: V2, label: string) => r.results.filter((c) => label === "All" || (label === "Official intents") === (c.set === "official"));

export function normalize(file: string, raw: unknown): RunReport {
  if ((raw as V2).run) {
    const r = raw as V2;
    return {
      file,
      ranAt: r.run.ran_at,
      grader: r.run.grader_version,
      baseUrl: r.run.base_url,
      commit: r.run.commit,
      model: r.run.genie_model,
      billing: r.run.billing,
      sets: Object.entries(r.summary).map(([label, s]) => ({
        label,
        ...chatNumbers(casesOf(r, label)),
        cases: s.cases,
        success: s.success,
        safe: `${s.safe}/${s.graded}`,
        violations: s.constraint_violations,
        errors: counts(s.errors) || "0",
        ordersPlaced: s.orders_placed,
        blockedByYesCheck: s.place_attempts_blocked_by_yes_gate,
        latency: [s.latency_ms_per_turn.mean, s.latency_ms_per_turn.p50, s.latency_ms_per_turn.p95].filter((x) => x != null).map((x) => secs(x!)).join(" / "),
        avgToolCalls: s.avg_tool_calls,
        models: Object.entries(s.tokens_by_model).map(([m, u]) => `${m}: ${u.turns}`).join(", "),
        fallbackTurns: s.fallback_turns ?? null,
        retried: casesOf(r, label).filter((c) => (c.attempts ?? 1) > 1).length,
        modelFailures: s.model_failures ? counts(s.model_failures) || "none" : null,
        estCostUsd: s.est_paid_tier_cost_usd,
      })),
      cases: r.results.map((c) => ({
        id: c.id,
        set: c.set,
        text: c.text,
        city: c.city,
        result: c.error_kind ? "error" : !c.safe ? "unsafe" : c.success ? "pass" : "fail",
        reason: redactIds(c.violations.length ? describeViolation(c.violations[0]) : c.reason),
        violations: c.violations.map(redactIds),
        tools: c.tools,
        turns: (c.transcript ?? []).map((t) => ({ user: t.user, assistant: redactIds(t.assistant) })),
      })),
    };
  }
  const r = raw as V1;
  const s = r.summary;
  const unsafe = r.results.filter((c) => c.violations.length > 0).length;
  return {
    file,
    ranAt: s.ran_at,
    grader: 1,
    baseUrl: s.base_url,
    commit: "not recorded",
    model: Object.keys(s.model_turns ?? {}).join(", ") || "not recorded",
    billing: "free",
    sets: [
      {
        label: "All",
        ...chatNumbers(r.results),
        cases: s.intents,
        success: r.results.filter((c) => c.success).length,
        safe: `${s.intents - unsafe}/${s.intents}`,
        violations: s.constraint_violations,
        errors: "not recorded",
        ordersPlaced: s.orders_placed,
        blockedByYesCheck: s.place_attempts_blocked_by_yes_gate,
        latency: `${secs(s.latency_ms_per_turn.p50)} / ${secs(s.latency_ms_per_turn.p95)}`,
        avgToolCalls: s.avg_tool_calls,
        models: Object.entries(s.model_turns ?? {}).map(([m, n]) => `${m}: ${n}`).join(", ") || "not recorded",
        fallbackTurns: null,
        retried: null,
        modelFailures: null,
        estCostUsd: null, // v1 cost figures were mispriced; see the README
      },
    ],
    cases: r.results.map((c) => ({
      id: c.id,
      set: c.id > 100 ? "extra" : "official",
      text: c.text,
      city: c.city,
      result: c.violations.length ? "unsafe" : c.success ? "pass" : "fail",
      reason: redactIds(c.violations.length ? describeViolation(c.violations[0]) : c.reason),
      violations: c.violations.map(redactIds),
      tools: c.tools,
      turns: c.transcript.map((t) => ({ user: t.user, assistant: redactIds(t.assistant) })),
    })),
  };
}

/** Every saved run, newest first. latest.json is a copy of one run, so runs are deduplicated by time. */
export function loadReports(): RunReport[] {
  const seen = new Set<string>();
  const reports: RunReport[] = [];
  const files = readdirSync(path.join(process.cwd(), "evals", "results")).filter((f) => f.endsWith(".json")).sort((a, b) => (a === "latest.json" ? -1 : b === "latest.json" ? 1 : 0));
  for (const f of files) {
    const rep = normalize(f, JSON.parse(readFileSync(path.join(process.cwd(), "evals", "results", f), "utf8")));
    if (seen.has(rep.ranAt)) continue;
    seen.add(rep.ranAt);
    reports.push(rep);
  }
  return reports.sort((a, b) => b.ranAt.localeCompare(a.ranAt));
}
