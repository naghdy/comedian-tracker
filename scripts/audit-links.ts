/**
 * Weekly external link audit for all comedian tourUrl values and all unique
 * upcoming ticketUrl values.
 *
 * Exits 1 only on confirmed hard failures (404, 410, 5xx, timeout, DNS/TLS).
 * Bot-blocked responses (403, 202, 429, WAF connection resets) are reported
 * separately and do not fail the audit.
 *
 * Usage:
 *   npm run audit-links
 *   npm run audit-links -- --report-file audit-report.json
 */
import { writeFileSync } from "node:fs";
import { SEED_COMEDIANS, SEED_SHOWS } from "../src/lib/seedData";
import {
  auditLinks,
  collectAuditTargets,
  formatAuditReportMarkdown,
} from "../src/lib/linkAudit";

function parseArg(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

const today = parseArg("--today") ?? process.env.SEO_TODAY ?? new Date().toISOString().slice(0, 10);
const reportFile = parseArg("--report-file") ?? process.env.MONITORING_REPORT_FILE;
const perDomainConcurrency = Number(
  parseArg("--per-domain-concurrency") ?? process.env.AUDIT_PER_DOMAIN_CONCURRENCY ?? "1",
);
const globalConcurrency = Number(
  parseArg("--global-concurrency") ?? process.env.AUDIT_GLOBAL_CONCURRENCY ?? "10",
);
const perDomainDelayMs = Number(
  parseArg("--per-domain-delay-ms") ?? process.env.AUDIT_PER_DOMAIN_DELAY_MS ?? "150",
);
const timeoutMs = Number(parseArg("--timeout-ms") ?? process.env.AUDIT_TIMEOUT_MS ?? "15000");

const runUrl =
  process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : undefined;

const targets = collectAuditTargets(SEED_COMEDIANS, SEED_SHOWS, today);
console.log(
  `Auditing ${targets.length} unique URLs across ${new Set(targets.map((t) => t.hostname)).size} domains (today=${today})...`,
);

const report = await auditLinks(targets, {
  today,
  perDomainConcurrency: Number.isFinite(perDomainConcurrency) ? perDomainConcurrency : 1,
  globalConcurrency: Number.isFinite(globalConcurrency) ? globalConcurrency : 10,
  perDomainDelayMs: Number.isFinite(perDomainDelayMs) ? perDomainDelayMs : 150,
  timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 15000,
});

if (reportFile) {
  writeFileSync(
    reportFile,
    JSON.stringify(
      {
        kind: "audit-links",
        ok: report.hardFailureCount === 0,
        markdown: formatAuditReportMarkdown(report, runUrl),
        report,
      },
      null,
      2,
    ),
  );
}

const secs = (report.durationMs / 1000).toFixed(1);
console.log(
  `Link audit finished in ${secs}s: ok=${report.okCount}, bot_blocked=${report.botBlockedCount}, hard_failure=${report.hardFailureCount}.`,
);

if (report.botBlockedCount > 0) {
  const blockedDomains = [
    ...new Set(
      report.results
        .filter((r) => r.classification === "bot_blocked")
        .map((r) => `${r.hostname} (${r.status ?? r.error ?? "reset"})`),
    ),
  ];
  console.log(`Bot-blocked (ignored): ${blockedDomains.slice(0, 10).join(", ")}${blockedDomains.length > 10 ? ` (+${blockedDomains.length - 10} more)` : ""}`);
}

if (report.hardFailureCount > 0) {
  console.error(`Hard failures (${report.hardFailureCount}):`);
  for (const item of report.results.filter((r) => r.classification === "hard_failure")) {
    const status = item.status !== undefined ? `HTTP ${item.status}` : item.error ?? "network error";
    console.error(`  - ${item.url} (${status}) [${item.sources.join("; ")}]`);
  }
  process.exit(1);
}

process.exit(0);
