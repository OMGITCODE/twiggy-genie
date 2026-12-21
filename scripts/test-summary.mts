/**
 * Turns Vitest's JSON report into a small committed summary for the /evals page
 * (counts only: no file paths, no output).
 *
 *   npm run test:report
 */
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const report = JSON.parse(readFileSync(".vitest-report.json", "utf8")) as {
  numTotalTests: number;
  numPassedTests: number;
  numFailedTests: number;
  numTotalTestSuites: number;
  testResults: unknown[];
  startTime: number;
};
let commit = "unknown";
try {
  commit = execSync("git rev-parse --short HEAD").toString().trim();
} catch {}
const summary = {
  ran_at: new Date(report.startTime).toISOString(),
  commit,
  files: report.testResults.length,
  total: report.numTotalTests,
  passed: report.numPassedTests,
  failed: report.numFailedTests,
};
writeFileSync("evals/tests-summary.json", JSON.stringify(summary, null, 1) + "\n");
console.log(`Tests: ${summary.passed}/${summary.total} passed in ${summary.files} files (commit ${commit})`);
if (summary.failed) process.exit(1);
