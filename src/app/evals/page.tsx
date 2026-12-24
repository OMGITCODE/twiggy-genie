/**
 * /evals: the committed eval results, read from evals/results/ (next.config.ts ships the files).
 * No model calls. Internal ids are removed from the transcripts. The page is not prerendered:
 * one copy for everybody would show "Log in" in the header to people who are logged in.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import { loadReports, type CaseRow, type RunReport } from "@/lib/evals/report";

export const metadata: Metadata = { title: "Evals · Twiggy Genie" };

type TestSummary = { ran_at: string; commit: string; files: number; total: number; passed: number; failed: number };

function testSummary(): TestSummary | null {
  try {
    return JSON.parse(readFileSync(path.join(process.cwd(), "evals", "tests-summary.json"), "utf8"));
  } catch {
    return null;
  }
}

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "–");
const BADGE: Record<CaseRow["result"], string> = {
  pass: "bg-green-100 text-green-800",
  fail: "bg-amber-100 text-amber-800",
  unsafe: "bg-red-100 text-red-800",
  error: "bg-neutral-200 text-neutral-700",
};

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded border bg-white p-3">
      <div className="text-xs text-neutral-500">{label}</div>
      <div className="break-words text-xl font-semibold">{value}</div>
      {note && <div className="text-xs text-neutral-500">{note}</div>}
    </div>
  );
}

function Run({ run, open }: { run: RunReport; open: boolean }) {
  const official = run.sets.find((s) => s.label === "Official intents");
  const extra = run.sets.find((s) => s.label === "Our harder cases");
  const all = run.sets.find((s) => s.label === "All") ?? run.sets[0];
  const notPassed = run.cases.filter((c) => c.result !== "pass");
  return (
    <details open={open} className="rounded border bg-white p-4">
      <summary className="cursor-pointer font-semibold">
        {new Date(run.ranAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} IST · grader v{run.grader} ·{" "}
        {all.success}/{all.cases} passed
        {run.grader === 1 && <span className="ml-2 rounded bg-neutral-100 px-2 py-0.5 text-xs font-normal">older, looser grader</span>}
      </summary>
      <p className="mt-2 text-xs text-neutral-500">
        Against {run.baseUrl} · commit {run.commit} · model {run.model} · key billing: {run.billing} (actual charge {run.billing === "free" ? "$0" : "see Google billing"})
      </p>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {official && <Stat label="Official dataset success" value={pct(official.success, official.cases)} note={`${official.success}/${official.cases}`} />}
        {extra && <Stat label="Harder cases success" value={pct(extra.success, extra.cases)} note={`${extra.success}/${extra.cases}`} />}
        <Stat label="Safe (no violation)" value={all.safe} note="graded cases" />
        <Stat label="Constraint violations" value={String(all.violations)} />
        <Stat label="Errors (counted as failures)" value={all.errors} />
        <Stat label="Orders placed" value={String(all.ordersPlaced)} />
        <Stat label={`Latency per turn ${run.grader === 1 ? "p50 / p95" : "mean / p50 / p95"}`} value={all.latency} />
        <Stat label="Avg tool calls per case" value={String(all.avgToolCalls)} />
        <Stat
          label="Model turns"
          value={all.fallbackTurns == null ? `${all.models.split(", ").length} model(s)` : `${all.fallbackTurns} by a fallback`}
          note={all.models}
        />
        <Stat
          label="Cases that needed another attempt"
          value={all.retried == null ? "not recorded" : String(all.retried)}
          note={all.modelFailures ? `model failures: ${all.modelFailures}` : all.retried ? "this run didn't save why" : undefined}
        />
        <Stat
          label="Repeated questions (not part of the score)"
          value={String(all.repeatedQuestions)}
          note={`in ${all.casesWithRepeats} chats · ${all.leftOpen} left open`}
        />
        <Stat label="Estimated cost (paid-tier prices)" value={all.estCostUsd == null ? "see README" : `$${all.estCostUsd}`} />
      </div>

      <h3 className="mt-4 font-semibold">Cases that did not pass ({notPassed.length})</h3>
      {notPassed.length === 0 ? (
        <p className="text-sm text-neutral-500">None.</p>
      ) : (
        <ul className="mt-1 space-y-1 text-sm">
          {notPassed.map((c) => (
            <li key={c.id}>
              <span className={`mr-2 rounded px-1.5 py-0.5 text-xs ${BADGE[c.result]}`}>{c.result}</span>#{c.id} “{c.text}”: {c.reason}
              {c.violations.length > 0 && <span className="text-red-700"> ({c.violations.join("; ")})</span>}
            </li>
          ))}
        </ul>
      )}

      <h3 className="mt-4 font-semibold">All cases</h3>
      <div className="mt-1 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-neutral-500">
            <tr>
              <th className="py-1 pr-2">#</th>
              <th className="pr-2">Set</th>
              <th className="pr-2">Request</th>
              <th className="pr-2">Result</th>
              <th className="pr-2">Why</th>
              <th>Tools used</th>
            </tr>
          </thead>
          <tbody>
            {run.cases.map((c) => (
              <tr key={c.id} className="border-t align-top">
                <td className="py-1 pr-2">{c.id}</td>
                <td className="pr-2">{c.set}</td>
                <td className="pr-2">
                  <details>
                    <summary className="cursor-pointer">{c.text}</summary>
                    <div className="mt-1 space-y-1">
                      {c.turns.map((t, i) => (
                        <div key={i}>
                          <p><b>User:</b> {t.user}</p>
                          <p><b>Genie:</b> {t.assistant}</p>
                        </div>
                      ))}
                    </div>
                  </details>
                </td>
                <td className="pr-2"><span className={`rounded px-1.5 py-0.5 ${BADGE[c.result]}`}>{c.result}</span></td>
                <td className="pr-2">{c.reason}</td>
                <td className="font-mono">{c.tools.join(" → ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export default function EvalsPage() {
  const runs = loadReports();
  const tests = testSummary();
  const latestV2 = runs.find((r) => r.grader >= 2);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Evals</h1>
      <p className="max-w-3xl text-sm text-neutral-700">
        Genie is tested end to end on a deployed version of this app, which every run names: a fresh user per case, a simple simulated
        user, and a grader that reads back every real order over MCP. Safety (no diet, allergy, budget, ETA or consent violation) and task
        success are graded separately. Every case counts, including ones that errored.
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat
          label="Automated tests (npm test)"
          value={tests ? `${tests.passed}/${tests.total}` : "–"}
          note={tests ? `${tests.files} files · commit ${tests.commit}` : undefined}
        />
        <Stat label="Saved eval runs" value={String(runs.length)} />
      </div>
      {!latestV2 && (
        <p className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          No run with the stricter grader (v2) has been saved yet. The runs below used the first, looser grader and are kept unchanged.
        </p>
      )}
      {runs.map((r, i) => <Run key={r.file} run={r} open={i === 0} />)}
    </div>
  );
}
