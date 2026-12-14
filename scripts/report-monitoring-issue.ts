/**
 * Opens or updates the single deduplicated `monitoring` GitHub Issue when a
 * post-deploy verification or weekly link audit workflow fails.
 *
 * Usage (in GitHub Actions with `issues: write`):
 *   tsx scripts/report-monitoring-issue.ts --report-file verify-report.json --workflow "Deploy GitHub Pages"
 */
import { existsSync, readFileSync } from "node:fs";
import { upsertMonitoringIssue } from "../src/lib/monitoringIssue";

function parseArg(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

const token = process.env.GITHUB_TOKEN;
const repo = process.env.GITHUB_REPOSITORY;
if (!token || !repo) {
  console.error("GITHUB_TOKEN and GITHUB_REPOSITORY are required to report a monitoring issue.");
  process.exit(1);
}

const reportFile = parseArg("--report-file") ?? process.env.MONITORING_REPORT_FILE;
const workflowName = parseArg("--workflow") ?? process.env.GITHUB_WORKFLOW ?? "Monitoring workflow";
const runUrl =
  process.env.GITHUB_SERVER_URL && process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_SERVER_URL}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : undefined;

let body = "";
if (reportFile && existsSync(reportFile)) {
  const parsed = JSON.parse(readFileSync(reportFile, "utf8")) as { markdown?: string };
  if (typeof parsed.markdown === "string" && parsed.markdown.trim()) {
    body = parsed.markdown.trim();
  }
}

if (!body) {
  body = [
    `### ${workflowName} failed`,
    "",
    "The monitoring job failed before a detailed report was written.",
    runUrl ? `- **Workflow run:** ${runUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

const result = await upsertMonitoringIssue({
  repo,
  token,
  body,
});

console.log(
  `Monitoring issue ${result.action}: #${result.issueNumber} (${result.issueUrl})`,
);
