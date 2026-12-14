import type { Comedian } from "../types";
import { comedianPath, SITE_URL } from "./seo";

export const DEFAULT_USER_AGENT =
  "comedian-tracker-monitor/1.0 (+https://github.com/naghdy/comedian-tracker)";

export type VerifyFailure = {
  check: string;
  url: string;
  status?: number;
  reason: string;
};

export type VerifyReport = {
  ok: boolean;
  baseUrl: string;
  today: string;
  attempts: number;
  bundleUrl?: string;
  matchedShowId?: string;
  checkedRoutes: number;
  checkedEvents: number;
  failures: VerifyFailure[];
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type VerifyLiveOptions = {
  baseUrl?: string;
  expectedKey: string;
  expectedShowIds: string[];
  comedians: Pick<Comedian, "id" | "name">[];
  today: string;
  maxAttempts?: number;
  initialDelayMs?: number;
  timeoutMs?: number;
  fetchFn?: FetchLike;
  sleepFn?: (ms: number) => Promise<void>;
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

/**
 * Extracts the Vite `./assets/` module bundle URL from index.html and resolves
 * it against `baseUrl`.
 */
export function extractModuleBundleUrl(html: string, baseUrl: string): string | null {
  const scriptRegex = /<script\b([^>]*)>/gi;
  for (const match of html.matchAll(scriptRegex)) {
    const attrs = match[1];
    if (!/\btype\s*=\s*["']module["']/i.test(attrs)) continue;
    const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (!srcMatch) continue;
    const src = srcMatch[1];
    if (!/(^|\/)assets\/.+\.js(\?.*)?$/i.test(src)) continue;
    return new URL(src, `${normalizeBaseUrl(baseUrl)}/`).toString();
  }
  return null;
}

export type ParsedComedyEvent = {
  name?: string;
  startDate?: string;
};

function collectComedyEvents(node: unknown, out: ParsedComedyEvent[]): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectComedyEvents(item, out);
    return;
  }
  const obj = node as Record<string, unknown>;
  const type = obj["@type"];
  const isComedyEvent =
    type === "ComedyEvent" || (Array.isArray(type) && type.includes("ComedyEvent"));
  if (isComedyEvent) {
    out.push({
      name: typeof obj.name === "string" ? obj.name : undefined,
      startDate: typeof obj.startDate === "string" ? obj.startDate : undefined,
    });
  }
  if (Array.isArray(obj["@graph"])) {
    collectComedyEvents(obj["@graph"], out);
  }
}

/**
 * Parses all `<script type="application/ld+json">` blocks in an HTML document
 * and returns all `ComedyEvent` items plus any JSON parse errors.
 */
export function extractComedyEvents(html: string): {
  events: ParsedComedyEvent[];
  parseErrors: string[];
} {
  const events: ParsedComedyEvent[] = [];
  const parseErrors: string[] = [];
  const blockRegex =
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

  for (const match of html.matchAll(blockRegex)) {
    const raw = match[1].trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      collectComedyEvents(parsed, events);
    } catch (err) {
      parseErrors.push(err instanceof Error ? err.message : String(err));
    }
  }
  return { events, parseErrors };
}

async function fetchText(
  fetchFn: FetchLike,
  url: string,
  timeoutMs: number,
): Promise<{ ok: boolean; status?: number; text?: string; error?: string }> {
  try {
    const res = await fetchFn(url, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": DEFAULT_USER_AGENT,
        "Cache-Control": "no-cache",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    return { ok: res.status === 200, status: res.status, text };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function runSingleAttempt(options: {
  baseUrl: string;
  expectedKey: string;
  expectedShowIds: string[];
  comedians: Pick<Comedian, "id" | "name">[];
  today: string;
  timeoutMs: number;
  fetchFn: FetchLike;
}): Promise<Omit<VerifyReport, "attempts">> {
  const { baseUrl, expectedKey, expectedShowIds, comedians, today, timeoutMs, fetchFn } = options;
  const failures: VerifyFailure[] = [];
  let bundleUrl: string | undefined;
  let matchedShowId: string | undefined;
  let checkedRoutes = 0;
  let checkedEvents = 0;

  // 1. Fetch home page and verify JS bundle contains current seed key & a current show ID.
  const homeUrl = `${baseUrl}/`;
  const homeRes = await fetchText(fetchFn, homeUrl, timeoutMs);
  checkedRoutes += 1;
  if (!homeRes.ok || !homeRes.text) {
    failures.push({
      check: "homepage",
      url: homeUrl,
      status: homeRes.status,
      reason: homeRes.error ?? `Expected HTTP 200, got ${homeRes.status}`,
    });
  } else {
    const extracted = extractModuleBundleUrl(homeRes.text, baseUrl);
    if (!extracted) {
      failures.push({
        check: "bundle-extract",
        url: homeUrl,
        status: homeRes.status,
        reason: "Could not find ./assets/ module script tag in homepage HTML",
      });
    } else {
      bundleUrl = extracted;
      const bundleRes = await fetchText(fetchFn, bundleUrl, timeoutMs);
      if (!bundleRes.ok || !bundleRes.text) {
        failures.push({
          check: "bundle-fetch",
          url: bundleUrl,
          status: bundleRes.status,
          reason: bundleRes.error ?? `Expected HTTP 200, got ${bundleRes.status}`,
        });
      } else {
        if (!bundleRes.text.includes(expectedKey)) {
          failures.push({
            check: "bundle-key",
            url: bundleUrl,
            status: bundleRes.status,
            reason: `Live bundle does not contain expected seed key "${expectedKey}"`,
          });
        }
        matchedShowId = expectedShowIds.find((id) => bundleRes.text!.includes(id));
        if (expectedShowIds.length > 0 && !matchedShowId) {
          failures.push({
            check: "bundle-show-id",
            url: bundleUrl,
            status: bundleRes.status,
            reason: "Live bundle does not contain any current show ID from seedData.ts",
          });
        }
      }
    }
  }

  // 2. Verify sitemap.xml and /comedians/ return HTTP 200.
  const sitemapUrl = `${baseUrl}/sitemap.xml`;
  const sitemapRes = await fetchText(fetchFn, sitemapUrl, timeoutMs);
  checkedRoutes += 1;
  if (!sitemapRes.ok || !sitemapRes.text) {
    failures.push({
      check: "sitemap",
      url: sitemapUrl,
      status: sitemapRes.status,
      reason: sitemapRes.error ?? `Expected HTTP 200, got ${sitemapRes.status}`,
    });
  } else if (!sitemapRes.text.includes("<urlset")) {
    failures.push({
      check: "sitemap",
      url: sitemapUrl,
      status: sitemapRes.status,
      reason: "sitemap.xml does not contain <urlset>",
    });
  }

  const indexUrl = `${baseUrl}/comedians/`;
  const indexRes = await fetchText(fetchFn, indexUrl, timeoutMs);
  checkedRoutes += 1;
  if (!indexRes.ok) {
    failures.push({
      check: "comedians-index",
      url: indexUrl,
      status: indexRes.status,
      reason: indexRes.error ?? `Expected HTTP 200, got ${indexRes.status}`,
    });
  }

  // 3. Verify every /comedians/<id>/ route returns HTTP 200 and has no expired ComedyEvent startDates.
  for (const comedian of comedians) {
    const routeUrl = `${baseUrl}${comedianPath(comedian.id)}`;
    const pageRes = await fetchText(fetchFn, routeUrl, timeoutMs);
    checkedRoutes += 1;
    if (!pageRes.ok || !pageRes.text) {
      failures.push({
        check: "comedian-page",
        url: routeUrl,
        status: pageRes.status,
        reason: pageRes.error ?? `Expected HTTP 200, got ${pageRes.status}`,
      });
      continue;
    }

    const { events, parseErrors } = extractComedyEvents(pageRes.text);
    for (const parseError of parseErrors) {
      failures.push({
        check: "json-ld-parse",
        url: routeUrl,
        status: pageRes.status,
        reason: `Invalid JSON-LD block: ${parseError}`,
      });
    }

    for (const event of events) {
      checkedEvents += 1;
      if (!event.startDate) {
        failures.push({
          check: "event-date",
          url: routeUrl,
          status: pageRes.status,
          reason: `ComedyEvent "${event.name ?? "unknown"}" is missing startDate`,
        });
        continue;
      }
      const eventDate = event.startDate.slice(0, 10);
      if (eventDate < today) {
        failures.push({
          check: "event-freshness",
          url: routeUrl,
          status: pageRes.status,
          reason: `Expired ComedyEvent "${event.name ?? comedian.name}" has startDate "${event.startDate}" earlier than build date "${today}"`,
        });
      }
    }
  }

  return {
    ok: failures.length === 0,
    baseUrl,
    today,
    bundleUrl,
    matchedShowId,
    checkedRoutes,
    checkedEvents,
    failures,
  };
}

/**
 * Verifies the live site with retries and exponential backoff to absorb GitHub
 * Pages CDN propagation delays.
 */
export async function verifyLiveSite(options: VerifyLiveOptions): Promise<VerifyReport> {
  const baseUrl = normalizeBaseUrl(options.baseUrl ?? SITE_URL);
  const maxAttempts = Math.max(1, options.maxAttempts ?? 5);
  const initialDelayMs = options.initialDelayMs ?? 5000;
  const timeoutMs = options.timeoutMs ?? 15000;
  const fetchFn = options.fetchFn ?? fetch;
  const sleepFn = options.sleepFn ?? defaultSleep;

  let lastReport: Omit<VerifyReport, "attempts"> | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    lastReport = await runSingleAttempt({
      baseUrl,
      expectedKey: options.expectedKey,
      expectedShowIds: options.expectedShowIds,
      comedians: options.comedians,
      today: options.today,
      timeoutMs,
      fetchFn,
    });
    if (lastReport.ok) {
      return { ...lastReport, attempts: attempt };
    }
    if (attempt < maxAttempts) {
      const delayMs = initialDelayMs * 2 ** (attempt - 1);
      await sleepFn(delayMs);
    }
  }

  return {
    ...(lastReport as Omit<VerifyReport, "attempts">),
    attempts: maxAttempts,
  };
}

export function formatVerifyReportMarkdown(report: VerifyReport, runUrl?: string): string {
  const lines: string[] = [
    `### Post-deploy live verification failed`,
    "",
    `- **Site:** ${report.baseUrl}`,
    `- **Build date (UTC):** ${report.today}`,
    `- **Attempts:** ${report.attempts}`,
    `- **Routes checked:** ${report.checkedRoutes}`,
    `- **ComedyEvents checked:** ${report.checkedEvents}`,
  ];
  if (report.bundleUrl) {
    lines.push(`- **Bundle URL:** ${report.bundleUrl}`);
  }
  if (runUrl) {
    lines.push(`- **Workflow run:** ${runUrl}`);
  }
  lines.push("", "| Check | URL | Status | Details |", "| --- | --- | --- | --- |");
  for (const failure of report.failures) {
    const status = failure.status !== undefined ? String(failure.status) : "network error";
    const reason = failure.reason.replace(/\|/g, "\\|").replace(/\n/g, " ");
    lines.push(`| \`${failure.check}\` | ${failure.url} | ${status} | ${reason} |`);
  }
  return lines.join("\n");
}
