/**
 * Post-deploy smoke test and freshness check against the live site.
 *
 * Usage:
 *   npm run verify-live
 *   npm run verify-live -- --url https://comediantracker.com --retries 5 --report-file verify-report.json
 */
import { writeFileSync } from "node:fs";
import { SEED_COMEDIANS, SEED_SHOWS } from "../src/lib/seedData";
import { SITE_URL } from "../src/lib/seo";
import { KEY } from "../src/lib/storage";
import { formatVerifyReportMarkdown, verifyLiveSite } from "../src/lib/verifyLive";

function parseArg(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

const baseUrl = parseArg("--url") ?? process.env.VERIFY_BASE_URL ?? SITE_URL;
const expectedKey = parseArg("--key") ?? process.env.VERIFY_EXPECTED_KEY ?? KEY;
const today = parseArg("--today") ?? process.env.SEO_TODAY ?? new Date().toISOString().slice(0, 10);
const maxAttempts = Number(parseArg("--retries") ?? process.env.VERIFY_RETRIES ?? "5");
const initialDelayMs = Number(
  parseArg("--initial-delay-ms") ?? process.env.VERIFY_INITIAL_DELAY_MS ?? "5000",
);
const reportFile = parseArg("--report-file") ?? process.env.MONITORING_REPORT_FILE;

const runUrl =
  process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : undefined;

const report = await verifyLiveSite({
  baseUrl,
  expectedKey,
  expectedShowIds: SEED_SHOWS.map((show) => show.id),
  comedians: SEED_COMEDIANS,
  today,
  maxAttempts: Number.isFinite(maxAttempts) && maxAttempts > 0 ? maxAttempts : 5,
  initialDelayMs: Number.isFinite(initialDelayMs) && initialDelayMs >= 0 ? initialDelayMs : 5000,
});

if (reportFile) {
  writeFileSync(
    reportFile,
    JSON.stringify(
      {
        kind: "verify-live",
        ok: report.ok,
        markdown: formatVerifyReportMarkdown(report, runUrl),
        report,
      },
      null,
      2,
    ),
  );
}

if (report.ok) {
  console.log(
    `Live verification passed on attempt ${report.attempts}: key="${expectedKey}", sampleShowId="${report.matchedShowId}", routes=${report.checkedRoutes}, events=${report.checkedEvents} (today=${today}).`,
  );
  process.exit(0);
}

console.error(`Live verification failed after ${report.attempts} attempt(s):`);
for (const failure of report.failures) {
  const status = failure.status !== undefined ? `HTTP ${failure.status}` : "network error";
  console.error(`  - [${failure.check}] ${failure.url} (${status}): ${failure.reason}`);
}
process.exit(1);
