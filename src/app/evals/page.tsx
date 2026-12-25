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

export const metadata: Metadata = { title: "Evaluation dashboard · Twiggy Genie" };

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
const when = (time: string) => new Date(time).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST";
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
          <span className="font-semibold">{when(run.ranAt)}</span>
          <span className="block text-sm text-muted">app version {run.commit}</span>
        </span>
        <CaseBars cases={run.cases} />
        <span className="w-28">
          <span className="font-semibold">{all.success}/{all.cases} passed</span>
          <span className={`block text-sm ${all.violations ? "text-chili" : "text-muted"}`}>{all.violations} violation{all.violations === 1 ? "" : "s"}</span>
        </span>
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
          <h4 className="text-lg">Cases that did not pass ({notPassed.length})</h4>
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
          <h4 className="text-lg">All cases</h4>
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
function Newest({ run }: { run: RunReport }) {
  const all = allOf(run);
  const [, p50, p95] = all.latency.split(" / ");
  const running = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7); // the version of this page, known only on Vercel
  return (
    <section aria-label="Newest run" className="card">
      <p className="font-semibold">Newest run: {when(run.ranAt)}, app version <code>{run.commit}</code></p>
      <div className="mt-4 flex flex-wrap gap-x-12 gap-y-5 sm:gap-x-20">
        <div>
          <p className="text-5xl font-bold [font-stretch:88%] sm:text-6xl">{all.success} of {all.cases}</p>
          <p className="mt-1">requests handled as asked</p>
        </div>
        <div>
          <p className={`text-5xl font-bold [font-stretch:88%] sm:text-6xl ${all.violations ? "text-chili" : "text-leaf"}`}>{all.violations}</p>
          <p className="mt-1">constraint violations</p>
        </div>
      </div>
      <p className="mt-4 text-sm text-muted">
        This score belongs to version {run.commit}.{running && running !== run.commit && ` This site now runs version ${running}, which this run did not test.`}
      </p>
      <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 border-t pt-5 md:grid-cols-4">
        <Figure label="Cases without a violation" value={all.safe} note="of the cases that could be graded" />
        <Figure label="Orders placed" value={String(all.ordersPlaced)} note="each one read back and checked" />
        <Figure label="Usual reply time" value={p50} note={`95% of replies within ${p95}`} />
        <Figure label="Cost at paid prices" value={all.estCostUsd == null ? "not recorded" : `$${all.estCostUsd.toFixed(2)}`} note={run.billing === "free" ? "the free tier charged $0" : undefined} />
      </dl>
    </section>
  );
}

function Grading() {
  return (
    <details className="group mt-2 mb-5 max-w-3xl">
      <summary className="inline-flex min-h-11 items-center gap-1 font-semibold text-link">
        How a run is graded <Icon name="down" className="size-4 group-open:rotate-180" />
      </summary>
      <ul className="mt-1 list-disc space-y-1.5 pl-5 text-muted">
        <li>Every case gets a new user. A simple script plays the user and answers Genie, for example “yes” after a bill.</li>
        <li>The grader is code, not an AI model. It reads every order back from the server over MCP.</li>
        <li><strong>Constraint violation:</strong> an order broke a rule for diet, allergies, budget, delivery time or the user’s yes.</li>
        <li><strong>Handled as asked:</strong> no rule was broken, and the order fits the request. If nothing fits, Genie has to give the real reason.</li>
        <li>When the AI model fails, a case gets up to three attempts. After that it counts as failed.</li>
      </ul>
    </details>
  );
}

export default function EvalsPage() {
  const runs = loadReports();
  const tests = testSummary();
  const newest = runs.find((r) => r.grader >= 2);
  const graders = [...new Set(runs.map((r) => r.grader))].sort((a, b) => b - a);
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-4xl">Evaluation dashboard</h1>
      <p className="mt-2 max-w-3xl text-muted">Each run sends food requests to a deployed copy of Genie and grades what the server really did, not what Genie said.</p>
      <Grading />
      {newest ? (
        <Newest run={newest} />
      ) : (
        <p className="rounded-xl bg-turmeric-soft p-4 text-turmeric">
          No run with the stricter grader (v2) has been saved yet. The runs below used the first, looser grader and are kept unchanged.
        </p>
      )}
      {tests && (
        <section aria-label="Automated tests" className="card mt-3 py-3">
          <p className="font-semibold">Automated tests: {tests.passed.toLocaleString("en-IN")} of {tests.total.toLocaleString("en-IN")} passed</p>
          <p className="text-sm text-muted">A separate check without an AI model: {tests.files} files, app version <code>{tests.commit}</code>, {when(tests.ran_at)}</p>
        </section>
      )}

      <h2 className="mt-12 text-3xl">All {runs.length} saved runs</h2>
      <p className="mt-2">One bar is one case. Open a run to see its numbers, what went wrong and every chat.</p>
      <p className="mt-1 flex flex-wrap items-end gap-x-5 gap-y-1 text-sm text-muted">
        {RESULT_NAMES.map((name) => <span key={name} className="flex items-end gap-1.5"><span className={`mb-0.5 w-1.5 rounded-t-xs ${RESULTS[name].bar}`} /> {RESULTS[name].label}</span>)}
      </p>
      {/* One list per grader: only runs with the same rules can be compared. */}
      {graders.map((grader) => (
        <section key={grader} className="mt-6">
          <h3 className="text-lg">Grader v{grader}</h3>
          <p className="mb-2 text-sm text-muted">
            {grader === 1 ? "The first grader was looser, so don’t compare these runs with the ones above. They are kept unchanged." : `Every run in this list was graded by version ${grader}, so you can compare them.`}
          </p>
          <div className="overflow-hidden rounded-2xl border border-b-0 bg-white">
            {runs.filter((r) => r.grader === grader).map((r) => <Run key={r.file} run={r} />)}
          </div>
        </section>
      ))}
    </div>
  );
}
