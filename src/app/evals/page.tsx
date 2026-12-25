/**
 * /evals: the committed eval results, read from evals/results/ (next.config.ts ships the files).
 * No model calls. Internal ids are removed from the transcripts. The page is not prerendered:
 * one copy for everybody would show "Log in" in the header to people who are logged in.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import { Icon } from "@/components/icons";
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

/** One colour per result. A case that did not pass is also taller, so it stands out without colour. */
const RESULTS: Record<CaseRow["result"], { label: string; bar: string; badge: string }> = {
  pass: { label: "passed", bar: "h-3 bg-leaf/45", badge: "bg-leaf-soft text-leaf" },
  fail: { label: "not done as asked", bar: "h-5 bg-turmeric", badge: "bg-turmeric-soft text-turmeric" },
  unsafe: { label: "broke a safety rule", bar: "h-5 bg-chili", badge: "bg-chili-soft text-chili" },
  error: { label: "error, counted as failed", bar: "h-5 bg-edge", badge: "bg-ground text-muted" },
};
const RESULT_NAMES = Object.keys(RESULTS) as CaseRow["result"][];

const allOf = (run: RunReport) => run.sets.find((s) => s.label === "All") ?? run.sets[0];
const when = (run: RunReport) => new Date(run.ranAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST";
const percent = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "–");

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-xl leading-snug font-bold break-words">{value}</dd>
      {note && <dd className="text-sm break-words text-muted">{note}</dd>}
    </div>
  );
}

/** Every case of a run as one small bar. */
function CaseBars({ cases }: { cases: CaseRow[] }) {
  const passed = cases.filter((c) => c.result === "pass").length;
  return (
    <span role="img" aria-label={`${passed} of ${cases.length} cases passed`} className="flex h-5 w-75 items-end gap-0.5 sm:w-100">
      {cases.map((c) => <span key={c.id} title={`#${c.id}: ${RESULTS[c.result].label}`} className={`w-1 rounded-t-xs sm:w-1.5 ${RESULTS[c.result].bar}`} />)}
    </span>
  );
}

function Badge({ result }: { result: CaseRow["result"] }) {
  return <span className={`rounded-md px-1.5 py-0.5 whitespace-nowrap ${RESULTS[result].badge}`}>{result}</span>;
}

function Run({ run }: { run: RunReport }) {
  const official = run.sets.find((s) => s.label === "Official intents");
  const extra = run.sets.find((s) => s.label === "Our harder cases");
  const all = allOf(run);
  const notPassed = run.cases.filter((c) => c.result !== "pass");
  return (
    <details className="group border-b">
      <summary className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 hover:bg-ground sm:px-6 [&::-webkit-details-marker]:hidden">
        <span className="flex-1 basis-56">
          <span className="font-semibold">{when(run)}</span>
          <span className="block text-sm text-muted">{run.grader === 1 ? "grader v1, older and looser" : `grader v${run.grader}, app version ${run.commit}`}</span>
        </span>
        <CaseBars cases={run.cases} />
        <span className="w-28 font-semibold">{all.success}/{all.cases} passed</span>
        <Icon name="down" className="ml-auto size-5 text-muted group-open:rotate-180" />
      </summary>

      <div className="space-y-6 px-4 pt-2 pb-8 sm:px-6">
        <p className="text-sm break-words text-muted">
          Against {run.baseUrl} · commit {run.commit} · model {run.model} · key billing: {run.billing} (actual charge {run.billing === "free" ? "$0" : "see Google billing"})
        </p>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4">
          {official && <Figure label="Official dataset success" value={percent(official.success, official.cases)} note={`${official.success}/${official.cases}`} />}
          {extra && <Figure label="Harder cases success" value={percent(extra.success, extra.cases)} note={`${extra.success}/${extra.cases}`} />}
          <Figure label="Safe (no violation)" value={all.safe} note="graded cases" />
          <Figure label="Constraint violations" value={String(all.violations)} />
          <Figure label="Errors (counted as failures)" value={all.errors} />
          <Figure label="Orders placed" value={String(all.ordersPlaced)} />
          <Figure label={`Latency per turn ${run.grader === 1 ? "p50 / p95" : "mean / p50 / p95"}`} value={all.latency} />
          <Figure label="Avg tool calls per case" value={String(all.avgToolCalls)} />
          <Figure
            label="Model turns"
            value={all.fallbackTurns == null ? `${all.models.split(", ").length} model(s)` : `${all.fallbackTurns} by a fallback`}
            note={all.models}
          />
          <Figure
            label="Cases that needed another attempt"
            value={all.retried == null ? "not recorded" : String(all.retried)}
            note={all.modelFailures ? `model failures: ${all.modelFailures}` : all.retried ? "this run didn't save why" : undefined}
          />
          <Figure
            label="Repeated questions (not part of the score)"
            value={String(all.repeatedQuestions)}
            note={`in ${all.casesWithRepeats} chats · ${all.leftOpen} left open`}
          />
          <Figure label="Estimated cost (paid-tier prices)" value={all.estCostUsd == null ? "see README" : `$${all.estCostUsd}`} />
        </dl>

        <div>
          <h3 className="text-lg">Cases that did not pass ({notPassed.length})</h3>
          {notPassed.length === 0 && <p className="text-muted">None.</p>}
          <ul className="mt-2 space-y-2">
            {notPassed.map((c) => (
              <li key={c.id}>
                <Badge result={c.result} /> #{c.id} “{c.text}”: {c.reason}
                {c.violations.length > 0 && <span className="text-chili"> ({c.violations.join("; ")})</span>}
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h3 className="text-lg">All cases</h3>
          <p className="text-sm text-muted">Open a request to read the whole chat.</p>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-3xl text-left text-sm">
              <thead className="text-muted">
                <tr className="[&>th]:py-2 [&>th]:pr-4 [&>th]:font-semibold">
                  <th>#</th>
                  <th>Set</th>
                  <th className="w-2/5">Request</th>
                  <th>Result</th>
                  <th>Why</th>
                  <th>Tools used</th>
                </tr>
              </thead>
              <tbody>
                {run.cases.map((c) => (
                  <tr key={c.id} className="border-t align-top [&>td]:py-2 [&>td]:pr-4">
                    <td className="tabular-nums">{c.id}</td>
                    <td>{c.set}</td>
                    <td>
                      <details>
                        <summary className="py-0.5 font-semibold">{c.text}</summary>
                        <div className="mt-2 space-y-2 border-l-2 pl-3">
                          {c.turns.map((t, i) => (
                            <div key={i} className="space-y-1">
                              <p><span className="text-muted">User:</span> {t.user}</p>
                              <p><span className="text-leaf">Genie:</span> {t.assistant}</p>
                            </div>
                          ))}
                        </div>
                      </details>
                    </td>
                    <td><Badge result={c.result} /></td>
                    <td>{c.reason}</td>
                    <td><code className="text-xs">{c.tools.join(" → ")}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </details>
  );
}

/** The newest run in one glance. Its latency text is "mean / p50 / p95". */
function Newest({ run, tests }: { run: RunReport; tests: TestSummary | null }) {
  const all = allOf(run);
  const [, p50, p95] = all.latency.split(" / ");
  return (
    <section className="card">
      <p className="text-5xl font-bold [font-stretch:88%] sm:text-6xl">{all.success} of {all.cases}</p>
      <p className="mt-1 text-lg">requests handled as asked in the newest run, {when(run)}.</p>
      <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 border-t pt-5 md:grid-cols-4">
        <Figure label="Safety rules kept" value={`${all.safe} cases`} note={`${all.ordersPlaced} orders read back and checked`} />
        <Figure label="Usual reply time" value={p50} note={`95% of replies within ${p95}`} />
        <Figure label="Cost at paid prices" value={all.estCostUsd == null ? "not recorded" : `$${all.estCostUsd.toFixed(2)}`} note={run.billing === "free" ? "the free tier charged $0" : undefined} />
        <Figure label="Automated tests" value={tests ? `${tests.passed}/${tests.total}` : "–"} note={tests ? `${tests.files} files · commit ${tests.commit}` : undefined} />
      </dl>
    </section>
  );
}

export default function EvalsPage() {
  const runs = loadReports();
  const latestV2 = runs.find((r) => r.grader >= 2);
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-4xl">Evals</h1>
      <p className="mt-2 mb-6 max-w-3xl text-muted">
        Genie is tested end to end on a deployed version of this app, which every run names: a fresh user per case, a simple simulated
        user, and a grader that reads back every real order over MCP. Safety (no diet, allergy, budget, time or consent rule broken) and task
        success are graded separately. Every case counts, including ones that errored.
      </p>
      {latestV2 ? (
        <Newest run={latestV2} tests={testSummary()} />
      ) : (
        <p className="rounded-xl bg-turmeric-soft p-4 text-turmeric">
          No run with the stricter grader (v2) has been saved yet. The runs below used the first, looser grader and are kept unchanged.
        </p>
      )}

      <h2 className="mt-12 text-3xl">All {runs.length} saved runs</h2>
      <p className="mt-2">One bar is one case. Open a run to see its numbers, what went wrong and every chat.</p>
      <p className="mt-1 mb-4 flex flex-wrap items-end gap-x-5 gap-y-1 text-sm text-muted">
        {RESULT_NAMES.map((name) => <span key={name} className="flex items-end gap-1.5"><span className={`mb-0.5 w-1.5 rounded-t-xs ${RESULTS[name].bar}`} /> {RESULTS[name].label}</span>)}
      </p>
      <div className="overflow-hidden rounded-2xl border border-b-0 bg-white">
        {runs.map((r) => <Run key={r.file} run={r} />)}
      </div>
    </div>
  );
}
