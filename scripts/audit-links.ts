/**
 * Audit outbound ticketUrl, official tourUrl, and data/venue-pages.json targets
 * for broken links and past-only club scrape targets.
 *
 * Read-only: never edits seed JSON files or localStorage keys.
 *
 * Usage:
 *   npm run audit-links
 *   npm run audit-links -- --format json
 *   npm run audit-links -- --scope venues
 *   npm run audit-links -- --scope tickets,tours --format markdown
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import venuePages from "../data/venue-pages.json";
import {
  ALL_AUDIT_SCOPES,
  DEFAULT_AUDIT_TIMEOUT_MS,
  DEFAULT_GLOBAL_CONCURRENCY,
  DEFAULT_PER_DOMAIN_CONCURRENCY,
  DEFAULT_PER_DOMAIN_DELAY_MS,
  formatAuditIssueBody,
  formatAuditMarkdown,
  hasActionableIssues,
  runLinkAudit,
  type AuditScope,
  type VenuePageEntry,
} from "../src/lib/linkAudit.ts";
import { SEED_COMEDIANS, SHOW_SEED_BUNDLES } from "../src/lib/seedData.ts";

type OutputFormat = "markdown" | "json";

type CliOptions = {
  format: OutputFormat;
  scopes: AuditScope[];
  today: string;
  jsonOut?: string;
  markdownOut?: string;
  issueBodyOut?: string;
  timeoutMs: number;
  globalConcurrency: number;
  perDomainConcurrency: number;
  perDomainDelayMs: number;
  failOnIssues: boolean;
  help: boolean;
};

const USAGE = `Usage: npm run audit-links -- [options]

Options:
  --format <markdown|json>     Output format printed to stdout (default: markdown)
  --json                       Shorthand for --format json
  --markdown                   Shorthand for --format markdown
  --scope <scope[,scope...]>   Filter scope: tickets, tours, venues, or all (repeatable; default: all)
  --today <YYYY-MM-DD>         Override audit date for upcoming/staleness checks (default: UTC today)
  --json-out <path>            Also write the full JSON report to a file
  --markdown-out <path>        Also write the Markdown summary to a file
  --issue-body-out <path>      Also write the GitHub issue body Markdown to a file
  --timeout-ms <ms>            Per-request timeout in milliseconds (default: ${DEFAULT_AUDIT_TIMEOUT_MS})
  --concurrency <n>            Global concurrent requests (default: ${DEFAULT_GLOBAL_CONCURRENCY})
  --per-domain-concurrency <n> Max concurrent requests per host (default: ${DEFAULT_PER_DOMAIN_CONCURRENCY})
  --per-domain-delay-ms <ms>   Polite delay between requests to the same host (default: ${DEFAULT_PER_DOMAIN_DELAY_MS})
  --fail-on-issues             Exit with status 1 if hard_failure or stale_target > 0
  -h, --help                   Show this help message
`;

function parsePositiveInt(flag: string, value: string | undefined, min = 0): number {
  if (!value) {
    throw new Error(`Missing value for ${flag}`);
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min) {
    throw new Error(`Invalid value for ${flag}: ${value}`);
  }
  return Math.floor(parsed);
}

function parseScopes(rawValues: string[]): AuditScope[] {
  if (rawValues.length === 0) return [...ALL_AUDIT_SCOPES];
  const scopes: AuditScope[] = [];
  for (const raw of rawValues) {
    for (const part of raw.split(",")) {
      const token = part.trim().toLowerCase();
      if (!token) continue;
      if (token === "all") {
        return [...ALL_AUDIT_SCOPES];
      }
      if (token === "tickets" || token === "tours" || token === "venues") {
        if (!scopes.includes(token)) scopes.push(token);
      } else {
        throw new Error(
          `Invalid --scope value "${part}". Expected one of: tickets, tours, venues, all.`,
        );
      }
    }
  }
  return scopes.length > 0 ? scopes : [...ALL_AUDIT_SCOPES];
}

function parseArgs(argv: string[]): CliOptions {
  let format: OutputFormat = "markdown";
  const rawScopes: string[] = [];
  let today = process.env.AUDIT_TODAY ?? new Date().toISOString().slice(0, 10);
  let jsonOut: string | undefined;
  let markdownOut: string | undefined;
  let issueBodyOut: string | undefined;
  let timeoutMs = DEFAULT_AUDIT_TIMEOUT_MS;
  let globalConcurrency = DEFAULT_GLOBAL_CONCURRENCY;
  let perDomainConcurrency = DEFAULT_PER_DOMAIN_CONCURRENCY;
  let perDomainDelayMs = DEFAULT_PER_DOMAIN_DELAY_MS;
  let failOnIssues = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      help = true;
      continue;
    }
    if (arg === "--json") {
      format = "json";
      continue;
    }
    if (arg === "--markdown") {
      format = "markdown";
      continue;
    }
    if (arg === "--fail-on-issues") {
      failOnIssues = true;
      continue;
    }
    if (arg === "--format") {
      const next = argv[++i]?.toLowerCase();
      if (next !== "markdown" && next !== "json") {
        throw new Error(`Invalid --format value "${next ?? ""}". Expected "markdown" or "json".`);
      }
      format = next;
      continue;
    }
    if (arg.startsWith("--format=")) {
      const next = arg.slice("--format=".length).toLowerCase();
      if (next !== "markdown" && next !== "json") {
        throw new Error(`Invalid --format value "${next}". Expected "markdown" or "json".`);
      }
      format = next;
      continue;
    }
    if (arg === "--scope") {
      const next = argv[++i];
      if (!next) throw new Error("Missing value for --scope");
      rawScopes.push(next);
      continue;
    }
    if (arg.startsWith("--scope=")) {
      rawScopes.push(arg.slice("--scope=".length));
      continue;
    }
    if (arg === "--today") {
      const next = argv[++i];
      if (!next || !/^\d{4}-\d{2}-\d{2}$/.test(next)) {
        throw new Error(`Invalid --today value "${next ?? ""}". Expected YYYY-MM-DD.`);
      }
      today = next;
      continue;
    }
    if (arg.startsWith("--today=")) {
      const next = arg.slice("--today=".length);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(next)) {
        throw new Error(`Invalid --today value "${next}". Expected YYYY-MM-DD.`);
      }
      today = next;
      continue;
    }
    if (arg === "--json-out") {
      jsonOut = argv[++i];
      if (!jsonOut) throw new Error("Missing value for --json-out");
      continue;
    }
    if (arg === "--markdown-out") {
      markdownOut = argv[++i];
      if (!markdownOut) throw new Error("Missing value for --markdown-out");
      continue;
    }
    if (arg === "--issue-body-out") {
      issueBodyOut = argv[++i];
      if (!issueBodyOut) throw new Error("Missing value for --issue-body-out");
      continue;
    }
    if (arg === "--timeout-ms") {
      timeoutMs = parsePositiveInt("--timeout-ms", argv[++i], 100);
      continue;
    }
    if (arg === "--concurrency") {
      globalConcurrency = parsePositiveInt("--concurrency", argv[++i], 1);
      continue;
    }
    if (arg === "--per-domain-concurrency") {
      perDomainConcurrency = parsePositiveInt("--per-domain-concurrency", argv[++i], 1);
      continue;
    }
    if (arg === "--per-domain-delay-ms") {
      perDomainDelayMs = parsePositiveInt("--per-domain-delay-ms", argv[++i], 0);
      continue;
    }
    throw new Error(`Unknown option: ${arg}`);
  }

  return {
    format,
    scopes: parseScopes(rawScopes),
    today,
    jsonOut,
    markdownOut,
    issueBodyOut,
    timeoutMs,
    globalConcurrency,
    perDomainConcurrency,
    perDomainDelayMs,
    failOnIssues,
    help,
  };
}

function writeOutputFile(filePath: string, content: string) {
  const fullPath = resolve(process.cwd(), filePath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf8");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }

  const report = await runLinkAudit({
    showBundles: SHOW_SEED_BUNDLES,
    comedians: SEED_COMEDIANS,
    venuePages: venuePages as VenuePageEntry[],
    today: options.today,
    scopes: options.scopes,
    timeoutMs: options.timeoutMs,
    globalConcurrency: options.globalConcurrency,
    perDomainConcurrency: options.perDomainConcurrency,
    perDomainDelayMs: options.perDomainDelayMs,
  });

  const jsonOutput = `${JSON.stringify(report, null, 2)}\n`;
  const markdownOutput = `${formatAuditMarkdown(report)}\n`;

  if (options.jsonOut) {
    writeOutputFile(options.jsonOut, jsonOutput);
  }
  if (options.markdownOut) {
    writeOutputFile(options.markdownOut, markdownOutput);
  }
  if (options.issueBodyOut) {
    const issueBody = formatAuditIssueBody(report, process.env.AUDIT_RUN_URL);
    writeOutputFile(options.issueBodyOut, issueBody);
  }

  if (options.format === "json") {
    process.stdout.write(jsonOutput);
  } else {
    process.stdout.write(markdownOutput);
  }

  if (options.failOnIssues && hasActionableIssues(report)) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
