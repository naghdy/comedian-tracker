import type { Comedian, Show } from "../types";
import { upcomingShows } from "./filters";

export const AUDIT_USER_AGENT =
  "comedian-tracker-link-audit/1.0 (+https://github.com/naghdy/comedian-tracker)";

export type LinkClassification = "ok" | "bot_blocked" | "hard_failure";

export type AuditTarget = {
  url: string;
  hostname: string;
  sources: string[];
};

export type AuditResult = {
  url: string;
  hostname: string;
  sources: string[];
  classification: LinkClassification;
  status?: number;
  error?: string;
  durationMs: number;
};

export type AuditReport = {
  today: string;
  totalUrls: number;
  totalDomains: number;
  okCount: number;
  botBlockedCount: number;
  hardFailureCount: number;
  durationMs: number;
  results: AuditResult[];
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type AuditLinksOptions = {
  today: string;
  perDomainConcurrency?: number;
  globalConcurrency?: number;
  perDomainDelayMs?: number;
  timeoutMs?: number;
  fetchFn?: FetchLike;
  sleepFn?: (ms: number) => Promise<void>;
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Collects all comedian `tourUrl` values and all unique upcoming non-sample
 * `ticketUrl` values, grouping source references per unique URL.
 */
export function collectAuditTargets(
  comedians: Comedian[],
  shows: Show[],
  today: string,
): AuditTarget[] {
  const map = new Map<string, AuditTarget>();
  const comedianNames = new Map(comedians.map((c) => [c.id, c.name]));

  const add = (rawUrl: string | undefined, source: string) => {
    const url = rawUrl?.trim();
    if (!url) return;
    let hostname = "invalid-url";
    try {
      hostname = new URL(url).hostname.toLowerCase();
    } catch {
      hostname = "invalid-url";
    }
    const existing = map.get(url);
    if (existing) {
      if (!existing.sources.includes(source)) existing.sources.push(source);
    } else {
      map.set(url, { url, hostname, sources: [source] });
    }
  };

  for (const comedian of comedians) {
    add(comedian.tourUrl, `${comedian.name} (tourUrl)`);
  }

  for (const show of upcomingShows(shows, today)) {
    if (show.sample) continue;
    const who = comedianNames.get(show.comedianId) ?? show.comedianId;
    add(show.ticketUrl, `${who} ${show.date} ${show.city} (ticketUrl)`);
  }

  return [...map.values()];
}

/**
 * Classifies an HTTP status code:
 * - 202, 403, 429 -> bot_blocked (WAF / anti-bot challenge or rate limit)
 * - other 2xx / 3xx -> ok
 * - 404, 410, 5xx, other 4xx -> hard_failure
 */
export function classifyHttpStatus(status: number): LinkClassification {
  if (status === 202 || status === 403 || status === 429) {
    return "bot_blocked";
  }
  if (status >= 200 && status < 400) {
    return "ok";
  }
  return "hard_failure";
}

function collectErrorSignals(error: unknown): { codes: string[]; messages: string[] } {
  const codes: string[] = [];
  const messages: string[] = [];
  let current: unknown = error;
  const seen = new Set<unknown>();

  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const obj = current as { code?: unknown; name?: unknown; message?: unknown; cause?: unknown };
    if (typeof obj.code === "string") codes.push(obj.code);
    if (typeof obj.name === "string") codes.push(obj.name);
    if (typeof obj.message === "string") messages.push(obj.message);
    current = obj.cause;
  }
  if (typeof error === "string") {
    messages.push(error);
  }
  return { codes, messages };
}

const WAF_RESET_CODES = new Set([
  "ECONNRESET",
  "UND_ERR_SOCKET",
  "EPIPE",
  "ERR_HTTP2_STREAM_ERROR",
  "ERR_HTTP2_SESSION_ERROR",
]);

const HARD_FAILURE_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "EAI_NONAME",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "TimeoutError",
  "AbortError",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "CERT_HAS_EXPIRED",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "ERR_SSL_WRONG_VERSION_NUMBER",
]);

/**
 * Classifies a network/fetch error:
 * - WAF connection resets (ECONNRESET, UND_ERR_SOCKET, socket hang up, other side closed) -> bot_blocked
 * - DNS, TLS, timeout, connection refused, and other errors -> hard_failure
 */
export function classifyNetworkError(error: unknown): {
  classification: Exclude<LinkClassification, "ok">;
  detail: string;
} {
  const { codes, messages } = collectErrorSignals(error);
  const detail = [...codes.filter((c) => c !== "TypeError" && c !== "Error"), ...messages]
    .filter(Boolean)
    .join(": ") || "Unknown network error";

  for (const code of codes) {
    if (HARD_FAILURE_CODES.has(code) || code.startsWith("CERT_") || code.startsWith("ERR_TLS_")) {
      return { classification: "hard_failure", detail };
    }
  }

  for (const code of codes) {
    if (WAF_RESET_CODES.has(code)) {
      return { classification: "bot_blocked", detail };
    }
  }

  const combinedMsg = messages.join(" ").toLowerCase();
  if (
    combinedMsg.includes("econnreset") ||
    combinedMsg.includes("socket hang up") ||
    combinedMsg.includes("other side closed") ||
    combinedMsg.includes("connection reset")
  ) {
    return { classification: "bot_blocked", detail };
  }

  return { classification: "hard_failure", detail };
}

async function checkSingleUrl(
  target: AuditTarget,
  fetchFn: FetchLike,
  timeoutMs: number,
): Promise<AuditResult> {
  const started = Date.now();
  try {
    const response = await fetchFn(target.url, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": AUDIT_USER_AGENT,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    // Cancel the response stream immediately so we don't download full pages or leak sockets.
    try {
      await response.body?.cancel();
    } catch {
      /* ignore cancel errors */
    }
    const classification = classifyHttpStatus(response.status);
    return {
      url: target.url,
      hostname: target.hostname,
      sources: target.sources,
      classification,
      status: response.status,
      durationMs: Date.now() - started,
    };
  } catch (err) {
    const { classification, detail } = classifyNetworkError(err);
    return {
      url: target.url,
      hostname: target.hostname,
      sources: target.sources,
      classification,
      error: detail,
      durationMs: Date.now() - started,
    };
  }
}

/**
 * Checks all target URLs with per-domain concurrency limiting, inter-request
 * domain throttling, and global concurrency control.
 */
export async function auditLinks(
  targets: AuditTarget[],
  options: AuditLinksOptions,
): Promise<AuditReport> {
  const started = Date.now();
  const perDomainConcurrency = Math.max(1, options.perDomainConcurrency ?? 1);
  const globalConcurrency = Math.max(1, options.globalConcurrency ?? 10);
  const perDomainDelayMs = Math.max(0, options.perDomainDelayMs ?? 150);
  const timeoutMs = options.timeoutMs ?? 15000;
  const fetchFn = options.fetchFn ?? fetch;
  const sleepFn = options.sleepFn ?? defaultSleep;

  const byDomain = new Map<string, AuditTarget[]>();
  for (const target of targets) {
    const list = byDomain.get(target.hostname);
    if (list) list.push(target);
    else byDomain.set(target.hostname, [target]);
  }

  // Process larger domain queues first to minimize tail latency.
  const domainQueues = [...byDomain.values()].sort((a, b) => b.length - a.length);
  const results: AuditResult[] = [];

  async function processDomain(queue: AuditTarget[]): Promise<void> {
    let index = 0;
    const workerCount = Math.min(perDomainConcurrency, queue.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (index < queue.length) {
        const currentIndex = index;
        index += 1;
        const target = queue[currentIndex];
        const result = await checkSingleUrl(target, fetchFn, timeoutMs);
        results.push(result);
        if (index < queue.length && perDomainDelayMs > 0) {
          await sleepFn(perDomainDelayMs);
        }
      }
    });
    await Promise.all(workers);
  }

  let domainIndex = 0;
  const domainWorkerCount = Math.min(globalConcurrency, domainQueues.length);
  const domainWorkers = Array.from({ length: domainWorkerCount }, async () => {
    while (domainIndex < domainQueues.length) {
      const current = domainQueues[domainIndex];
      domainIndex += 1;
      await processDomain(current);
    }
  });
  await Promise.all(domainWorkers);

  let okCount = 0;
  let botBlockedCount = 0;
  let hardFailureCount = 0;
  for (const r of results) {
    if (r.classification === "ok") okCount += 1;
    else if (r.classification === "bot_blocked") botBlockedCount += 1;
    else hardFailureCount += 1;
  }

  return {
    today: options.today,
    totalUrls: targets.length,
    totalDomains: byDomain.size,
    okCount,
    botBlockedCount,
    hardFailureCount,
    durationMs: Date.now() - started,
    results,
  };
}

export function formatAuditReportMarkdown(report: AuditReport, runUrl?: string): string {
  const hardFailures = report.results.filter((r) => r.classification === "hard_failure");
  const lines: string[] = [
    `### Weekly link audit detected ${hardFailures.length} hard failure(s)`,
    "",
    `- **Audit date (UTC):** ${report.today}`,
    `- **Total URLs checked:** ${report.totalUrls} across ${report.totalDomains} domains`,
    `- **OK:** ${report.okCount} | **Bot-blocked (ignored):** ${report.botBlockedCount} | **Hard failures:** ${report.hardFailureCount}`,
  ];
  if (runUrl) {
    lines.push(`- **Workflow run:** ${runUrl}`);
  }
  if (hardFailures.length > 0) {
    lines.push("", "| URL | Status / Error | Referenced by |", "| --- | --- | --- |");
    for (const item of hardFailures) {
      const statusText =
        item.status !== undefined
          ? `HTTP ${item.status}`
          : (item.error ?? "network error").replace(/\|/g, "\\|").replace(/\n/g, " ");
      const refs = item.sources.slice(0, 3).join(", ") + (item.sources.length > 3 ? ` (+${item.sources.length - 3} more)` : "");
      lines.push(`| ${item.url} | ${statusText} | ${refs.replace(/\|/g, "\\|")} |`);
    }
  }
  return lines.join("\n");
}
